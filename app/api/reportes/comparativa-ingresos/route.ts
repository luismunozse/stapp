import { NextResponse } from "next/server"
import { requireIngresosAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura } from "@/lib/sucursal"
import { leerIngresosPeriodo } from "@/lib/reportes/ingresos-periodo"
import { DEFAULT_TIMEZONE, getZonedParts, monthRangeUtc } from "@/lib/timezone"
import { nombreMesCivil } from "@/lib/finanzas-period"

/**
 * GET /api/reportes/comparativa-ingresos
 * Compara ingresos del mes actual vs mes anterior (cash basis).
 * La cuenta de cada mes es la del resumen de ingresos (lib/reportes/ingresos-periodo).
 */
export async function GET() {
  try {
    const { error, organizationId, role, session } = await requireIngresosAccess()
    if (error) return error

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    const { data: orgTz } = await supabaseAdmin
      .from("organizations")
      .select("zona_horaria")
      .eq("id", organizationId!)
      .single()
    const tz = orgTz?.zona_horaria ?? DEFAULT_TIMEZONE

    const now = new Date()
    // Mes civil de `now` en la tz de la org — los límites Y los labels derivan de
    // acá. Antes los límites salían de now.getMonth() (UTC en Vercel), así que en
    // el tramo 21-24h del último día del mes las ventas caían en el mes siguiente
    // y quedaban desincronizadas del nombre del mes mostrado.
    const { year: anioCivil, month: mesCivil } = getZonedParts(now, tz)
    const sumarMes = async (mes: number) => {
      const rango = monthRangeUtc(anioCivil, mes, tz)
      const { facturas, ventas, cobros, totalIngresos, totalNotasCredito } = await leerIngresosPeriodo({
        organizationId: organizationId!,
        desdeISO: rango.desde.toISOString(),
        hastaISO: rango.hasta.toISOString(),
        filtro,
      })
      // IVA breakdown: ventas iva_monto + facturas iva; cobros_orden have no breakdown
      const totalIva =
        ventas.reduce((s, v) => s + Number(v.iva_monto || 0), 0) + facturas.reduce((s, f) => s + Number(f.iva || 0), 0)
      return {
        total: totalIngresos,
        cantidad: ventas.length + facturas.length + cobros.length,
        totalNotasCredito,
        totalIva,
      }
    }

    const [actual, anterior] = await Promise.all([sumarMes(mesCivil), sumarMes(mesCivil - 1)])

    const promedioActual = actual.cantidad > 0 ? actual.total / actual.cantidad : 0
    const promedioAnterior = anterior.cantidad > 0 ? anterior.total / anterior.cantidad : 0

    let porcentajeCambio = 0
    let direccion: "up" | "down" | "neutral" = "neutral"
    if (anterior.total > 0) {
      porcentajeCambio = ((actual.total - anterior.total) / anterior.total) * 100
      direccion = porcentajeCambio > 0 ? "up" : porcentajeCambio < 0 ? "down" : "neutral"
    } else if (actual.total > 0) {
      porcentajeCambio = 100
      direccion = "up"
    }

    // anioCivil / mesCivil ya se resolvieron arriba desde la tz de la org, así
    // que los nombres de mes coinciden con los límites de las queries.
    return NextResponse.json({
      mesActual: {
        nombre: nombreMesCivil(anioCivil, mesCivil, tz).completo,
        // NET income (base imponible) after notas de crédito y devoluciones
        total: actual.total,
        totalIva: actual.totalIva,
        cantidad: actual.cantidad,
        promedio: promedioActual,
        totalNotasCredito: actual.totalNotasCredito,
      },
      mesAnterior: {
        nombre: nombreMesCivil(anioCivil, mesCivil - 1, tz).completo,
        // NET income (base imponible) after notas de crédito y devoluciones
        total: anterior.total,
        totalIva: anterior.totalIva,
        cantidad: anterior.cantidad,
        promedio: promedioAnterior,
        totalNotasCredito: anterior.totalNotasCredito,
      },
      cambio: {
        porcentaje: Math.round(porcentajeCambio * 10) / 10,
        direccion,
        diferencia: actual.total - anterior.total,
      },
    })
  } catch (error) {
    console.error("Error en comparativa de ingresos:", error)
    return NextResponse.json(
      { error: "Error al obtener comparativa de ingresos" },
      { status: 500 }
    )
  }
}

import { NextResponse } from "next/server"
import { requireCajaAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { fetchMovimientosDia, computeTotales } from "@/lib/caja-utils"
import { efectivoEsperado } from "@/lib/caja/efectivo-esperado"
import { sucursalParaLectura } from "@/lib/sucursal"
import { round2 } from "@/lib/ventas/totales"
import { z } from "zod"

const cierreSchema = z.object({
  conteoFisico: z.number().min(0, "El conteo físico no puede ser negativo"),
  observaciones: z.string().optional(),
})

type AccesoCaja = Awaited<ReturnType<typeof requireCajaAccess>>

/** La sesión abierta que esta persona puede arquear, o la respuesta de rechazo. */
async function sesionParaArqueo(id: string, { organizationId, role, session }: AccesoCaja) {
  // Obtener sesión y verificar
  const { data: sesion } = await supabaseAdmin
    .from("sesiones_caja")
    .select("*")
    .eq("id", id)
    .eq("organization_id", organizationId!)
    .single()

  if (!sesion) {
    return { rechazo: NextResponse.json({ error: "Sesión no encontrada" }, { status: 404 }) }
  }

  // Guard de alcance por sucursal para los roles atados a una. El id de la
  // sesión viaja en la URL y el VENDEDOR está atado a su sucursal: sin esto
  // cierra —y arquea— la caja de otra sucursal escribiendo otro id.
  //
  // 404 y no 403: quién tiene caja abierta en la sucursal de al lado no es
  // asunto suyo. Mismo criterio que el DELETE de movimientos.
  //
  // El ADMIN queda fuera del guard a propósito: hasta ahora cerraba
  // cualquier sesión de la organización tuviera el selector de sucursal
  // donde lo tuviera, y ese alcance no es lo que este permiso vino a tocar.
  if (role !== "ADMIN") {
    const filtro = await sucursalParaLectura({
      role,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    if (sesion.sucursal_id !== filtro.sucursalId) {
      return { rechazo: NextResponse.json({ error: "Sesión no encontrada" }, { status: 404 }) }
    }
  }

  if (sesion.estado === "CERRADA") {
    return { rechazo: NextResponse.json({ error: "La sesión ya está cerrada" }, { status: 400 }) }
  }

  return { sesion }
}

/**
 * Efectivo esperado de la sesión: todo lo que se movió en SU sucursal desde que se
 * abrió. Es la única cuenta del arqueo: la muestra la ventana (GET) y la guarda el
 * cierre (POST).
 */
async function calcularArqueo(
  organizationId: string,
  sesion: { opened_at: string; saldo_inicial: string | null; sucursal_id: string | null }
) {
  const movimientos = await fetchMovimientosDia(
    organizationId,
    sesion.opened_at,
    new Date().toISOString(),
    undefined,
    sesion.sucursal_id
  )
  const totales = computeTotales(movimientos)
  const saldoInicial = parseFloat(sesion.saldo_inicial || "0")
  return { totales, saldoInicial, esperado: efectivoEsperado(saldoInicial, totales) }
}

// GET - Arqueo de la sesión abierta, para mostrar antes de cerrar. No guarda nada.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const acceso = await requireCajaAccess()
    if (acceso.error) return acceso.error

    const { id } = await params
    const { sesion, rechazo } = await sesionParaArqueo(id, acceso)
    if (rechazo) return rechazo

    const { totales, saldoInicial, esperado } = await calcularArqueo(acceso.organizationId!, sesion)
    return NextResponse.json({
      openedAt: sesion.opened_at,
      saldoInicial,
      totalIngresosEfectivo: totales.totalIngresosEfectivo,
      totalEgresosEfectivo: totales.totalEgresosEfectivo,
      totalCostosFinancieros: totales.totalCostosFinancieros,
      esperado,
      // Todos los medios de pago y sin el saldo inicial, igual que el resumen del día.
      totalTurno: totales.totalDia,
      ingresoReal: totales.ingresoReal,
    })
  } catch (err) {
    console.error("Error calculando arqueo:", err)
    return NextResponse.json({ error: "Error al calcular el efectivo de la caja" }, { status: 500 })
  }
}

// POST - Cerrar sesión de caja (arqueo)
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const acceso = await requireCajaAccess()
    if (acceso.error) return acceso.error
    const { organizationId, userId } = acceso

    const { id } = await params
    const body = await request.json()
    const parsed = cierreSchema.parse(body)

    const { sesion, rechazo } = await sesionParaArqueo(id, acceso)
    if (rechazo) return rechazo

    const { totales, saldoInicial, esperado } = await calcularArqueo(organizationId!, sesion)
    // Redondeo a centavos: la diferencia guardada tiene que coincidir con la que
    // el cajero vio en el diálogo (sin ruido de float tipo 0.30000000000000004).
    const diferencia = round2(parsed.conteoFisico - esperado)

    // Actualizar sesión con optimistic lock en estado='ABIERTA' para evitar doble cierre
    const { data: updatedRows, error: updateError } = await supabaseAdmin
      .from("sesiones_caja")
      .update({
        estado: "CERRADA",
        usuario_cierre_id: userId!,
        total_ingresos: totales.totalIngresos,
        total_egresos: totales.totalEgresos,
        total_ingresos_efectivo: totales.totalIngresosEfectivo,
        total_egresos_efectivo: totales.totalEgresosEfectivo,
        conteo_fisico: parsed.conteoFisico,
        diferencia,
        observaciones_cierre: parsed.observaciones || null,
        closed_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .eq("estado", "ABIERTA")
      .select()

    if (updateError) {
      console.error("Error closing sesion:", updateError)
      return NextResponse.json({ error: "Error al cerrar caja" }, { status: 500 })
    }

    if (!updatedRows || updatedRows.length === 0) {
      return NextResponse.json(
        { error: "La sesión ya está cerrada o no está abierta" },
        { status: 400 }
      )
    }

    const updated = updatedRows[0]

    return NextResponse.json({
      sesion: updated,
      arqueo: {
        saldoInicial,
        totalIngresosEfectivo: totales.totalIngresosEfectivo,
        totalEgresosEfectivo: totales.totalEgresosEfectivo,
        esperado,
        conteoFisico: parsed.conteoFisico,
        diferencia,
      },
    })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error closing caja:", err)
    return NextResponse.json({ error: "Error al cerrar caja" }, { status: 500 })
  }
}

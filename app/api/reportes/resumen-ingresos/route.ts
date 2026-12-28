import { NextResponse } from "next/server"
import { requireIngresosAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura } from "@/lib/sucursal"
import { leerIngresosPeriodo } from "@/lib/reportes/ingresos-periodo"
import { cuentaSoloServicios, leerIngresosSoloServicios } from "@/lib/reportes/ingresos-solo-servicios"
import { gananciaRepuestos, repartoVacio } from "@/lib/reportes/clasificacion-ingresos"
import { getDeviceTypeLabel } from "@/lib/device-types"
import { DEFAULT_TIMEZONE, dayRangeUtc, getZonedParts, monthRangeUtc } from "@/lib/timezone"
import { nombreMesCivil } from "@/lib/finanzas-period"

export async function GET(request: Request) {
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

    const { searchParams } = new URL(request.url)
    const desdeParam = searchParams.get("desde")
    const hastaParam = searchParams.get("hasta")
    const meses = parseInt(searchParams.get("meses") || "6")

    const now = new Date()

    // Rango explícito (desde/hasta) tiene prioridad sobre `meses`.
    // Sin rango, se usa la ventana de los últimos N meses (default 6).
    // Días y meses de la organización: con la hora del servidor (UTC) las
    // ventas de la noche del último día del mes caían en el mes siguiente.
    let fechaDesde: Date
    let fechaHasta: Date
    if (desdeParam && hastaParam) {
      fechaDesde = new Date(dayRangeUtc(desdeParam, tz).desde)
      fechaHasta = new Date(dayRangeUtc(hastaParam, tz).hasta)
    } else {
      const hoy = getZonedParts(now, tz)
      fechaDesde = monthRangeUtc(hoy.year, hoy.month - meses + 1, tz).desde
      fechaHasta = now
    }

    const desdeISO = fechaDesde.toISOString()
    const hastaISO = fechaHasta.toISOString()

    // Mes (YYYY-MM) de un instante en la zona de la organización
    const mesDe = (fecha: string | Date) => {
      const { year, month } = getZonedParts(new Date(fecha), tz)
      return `${year}-${String(month).padStart(2, "0")}`
    }

    // Claves de mes (YYYY-MM) que abarca el rango, en orden.
    const monthKeys: string[] = []
    {
      const ini = getZonedParts(fechaDesde, tz)
      const fin = getZonedParts(fechaHasta, tz)
      let y = ini.year
      let m = ini.month
      while (y < fin.year || (y === fin.year && m <= fin.month)) {
        monthKeys.push(`${y}-${String(m).padStart(2, "0")}`)
        m++
        if (m > 12) {
          m = 1
          y++
        }
      }
    }

    // Las lecturas y los totales viven en lib/reportes/ingresos-periodo: Costos
    // de garantías compara contra este mismo total.
    const ingresos = await leerIngresosPeriodo({ organizationId: organizationId!, desdeISO, hastaISO, filtro })
    const { facturas, ventas, cobros, totalServicios, totalVentas, totalNotasCredito, totalIngresos } = ingresos

    // Aggregate por mes
    const ingresosPorMes: Record<string, { servicios: number; ventas: number }> = {}
    // Aggregate por mes × método de pago (facturas sin método → SIN_ESPECIFICAR)
    const metodoPorMes: Record<string, Record<string, number>> = {}
    for (const key of monthKeys) {
      ingresosPorMes[key] = { servicios: 0, ventas: 0 }
      metodoPorMes[key] = {}
    }

    const addMetodo = (key: string, metodo: string, monto: number) => {
      if (!metodoPorMes[key]) return
      metodoPorMes[key][metodo] = (metodoPorMes[key][metodo] || 0) + monto
    }

    for (const f of facturas) {
      const key = mesDe(f.fecha)
      // NET: subtotal (== total when no IVA — EXENTO no-op)
      const monto = Number((f as any).subtotal || f.total || 0)
      if (ingresosPorMes[key]) ingresosPorMes[key].servicios += monto
      // Método de pago: prorratear el neto según los pagos_parciales (que son brutos).
      // El bruto de referencia es factura.total; si no hay pagos, cae en SIN_ESPECIFICAR.
      const pagos = ((f as any).pagos_parciales || []) as { monto: any; metodo_pago: string }[]
      const brutoTotal = Number(f.total || 0)
      if (pagos.length > 0 && brutoTotal > 0) {
        for (const p of pagos) {
          const share = Number(p.monto || 0) / brutoTotal
          addMetodo(key, p.metodo_pago || "OTRO", monto * share)
        }
      } else {
        addMetodo(key, "SIN_ESPECIFICAR", monto)
      }
    }

    for (const c of cobros) {
      const key = mesDe(c.created_at)
      // Direct order payments: no IVA breakdown — kept at gross (face value)
      const monto = Number(c.monto || 0)
      if (ingresosPorMes[key]) ingresosPorMes[key].servicios += monto
      addMetodo(key, c.metodo_pago || "EFECTIVO", monto)
    }

    for (const v of ventas) {
      const key = mesDe(v.created_at)
      // NET: COALESCE(iva_neto, total) — iva_neto is NULL for EXENTO/legacy (no-op)
      const monto = Number((v as any).iva_neto ?? v.total ?? 0)
      if (ingresosPorMes[key]) ingresosPorMes[key].ventas += monto
      // Método: prorratear según los pagos reales (como las facturas con sus
      // pagos_parciales). Con la cabecera, una venta mitad efectivo y mitad
      // tarjeta iba toda a efectivo, y una fiada figuraba como cobrada.
      const pagos = ((v as any).pagos_venta || []) as { monto: any; metodo_pago: string }[]
      const bruto = Number(v.total || 0)
      if (pagos.length === 0) {
        // Ventas viejas sin filas de pago: el método de la cabecera (una fiada
        // nueva figura como CUENTA_CORRIENTE)
        addMetodo(key, (v as any).metodo_pago || "OTRO", monto)
      } else if (bruto > 0) {
        let cubierto = 0
        for (const p of pagos) {
          const share = Math.min(Number(p.monto || 0) / bruto, 1 - cubierto)
          if (share <= 0) continue
          addMetodo(key, p.metodo_pago || "OTRO", monto * share)
          cubierto += share
        }
        if (cubierto < 0.9999) addMetodo(key, "PENDIENTE_COBRO", monto * (1 - cubierto))
      }
    }

    const porMes = Object.entries(ingresosPorMes)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, data]) => {
        const [year, month] = key.split("-")
        const nombreMes = nombreMesCivil(parseInt(year), parseInt(month), tz)
        return {
          mes: nombreMes.corto,
          mesCompleto: nombreMes.completo,
          servicios: data.servicios,
          ventas: data.ventas,
          total: data.servicios + data.ventas,
        }
      })

    // Desglose mensual por método de pago (para el selector de mes en el frontend)
    const porMetodoPago = Object.entries(metodoPorMes)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, metodos]) => {
        const [year, month] = key.split("-")
        const nombreMes = nombreMesCivil(parseInt(year), parseInt(month), tz)
        const lista = Object.entries(metodos)
          // Al prorratear quedan restos binarios (199.99999…): a centavos
          .map(([metodo, monto]) => ({ metodo, monto: Math.round(monto * 100) / 100 }))
          .sort((a, b) => b.monto - a.monto)
        return {
          mesKey: key,
          mes: nombreMes.corto,
          mesCompleto: nombreMes.completo,
          total: lista.reduce((sum, m) => sum + m.monto, 0),
          metodos: lista,
        }
      })

    // Aggregate por tipo de dispositivo (facturas + cobros, dedupe por orden)
    const dispositivoMap = new Map<string, { total: number; cantidad: number }>()

    for (const f of facturas) {
      const orden = f.ordenes_servicio as any
      const tipo = orden?.tipo_dispositivo || "OTRO"
      const tipoDisp = orden?.tipos_dispositivo as any
      const label = getDeviceTypeLabel(tipo, tipoDisp?.nombre)
      const existing = dispositivoMap.get(label) || { total: 0, cantidad: 0 }
      // NET: subtotal (== total when no IVA — EXENTO no-op)
      existing.total += Number((f as any).subtotal || f.total || 0)
      existing.cantidad++
      dispositivoMap.set(label, existing)
    }

    for (const c of cobros) {
      const orden = c.ordenes_servicio as any
      const tipo = orden?.tipo_dispositivo || "OTRO"
      const tipoDisp = orden?.tipos_dispositivo as any
      const label = getDeviceTypeLabel(tipo, tipoDisp?.nombre)
      const existing = dispositivoMap.get(label) || { total: 0, cantidad: 0 }
      existing.total += Number(c.monto || 0)
      existing.cantidad++
      dispositivoMap.set(label, existing)
    }

    const porDispositivo = Array.from(dispositivoMap.entries())
      .map(([tipo, data]) => ({ tipo, total: data.total, cantidad: data.cantidad }))
      .sort((a, b) => b.total - a.total)

    // IVA breakdown: facturas iva + ventas iva_monto; cobros_orden have no breakdown
    const totalIvaFacturas = facturas.reduce((sum, f) => sum + Number((f as any).iva || 0), 0)
    const totalIvaVentas = ventas.reduce((sum, v) => sum + Number((v as any).iva_monto || 0), 0)
    const totalIva = totalIvaFacturas + totalIvaVentas

    // Solo con la opción prendida (migración 457): apagada, la respuesta es la de
    // siempre, sin claves nuevas. El costo y la ganancia son datos de ADMIN.
    let soloServicios: Record<string, unknown> | null = null
    if (await cuentaSoloServicios(organizationId!)) {
      const reparto = await leerIngresosSoloServicios(organizationId!, ingresos, mesDe)
      const centavos = (n: number) => Math.round(n * 100) / 100
      soloServicios = {
        servicios: centavos(reparto.total.servicios),
        repuestosCobrados: centavos(reparto.total.repuestos),
        porMes: monthKeys.map((key, i) => {
          const mes = reparto.porMes[key] ?? repartoVacio()
          return {
            mes: porMes[i].mes,
            mesCompleto: porMes[i].mesCompleto,
            servicios: centavos(mes.servicios),
            repuestos: centavos(mes.repuestos),
          }
        }),
        ...(role === "ADMIN"
          ? {
              gananciaRepuestos: centavos(gananciaRepuestos(reparto.total)),
              costoRepuestos: centavos(reparto.total.costoRepuestos),
              repuestosSinCosto: reparto.repuestosSinCosto,
            }
          : {}),
      }
    }

    return NextResponse.json({
      resumen: {
        // NET income (base imponible) after notas de crédito y devoluciones
        totalIngresos,
        totalServicios,
        totalVentas,
        totalIva,
        totalNotasCredito,
        cantidadServicios: facturas.length + cobros.length,
        cantidadVentas: ventas.length,
      },
      porMes,
      porMetodoPago,
      porDispositivo,
      periodo: {
        desde: fechaDesde.toISOString(),
        hasta: fechaHasta.toISOString(),
        meses: monthKeys.length,
      },
      ...(soloServicios ? { soloServicios } : {}),
    })
  } catch (error) {
    console.error("Error en resumen de ingresos:", error)
    return NextResponse.json(
      { error: "Error al obtener resumen de ingresos" },
      { status: 500 }
    )
  }
}

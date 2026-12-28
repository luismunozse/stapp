import { z } from "zod"
import { hasCajaAccess, resolveVendedoresManejanCaja } from "@/lib/auth-utils"
import { computeTotales, fetchMovimientosDia } from "@/lib/caja-utils"
import { efectivoEsperado } from "@/lib/caja/efectivo-esperado"
import { orgExigeCajaAbierta } from "@/lib/caja/sesion-abierta"
import { supabaseAdmin } from "@/lib/supabase"
import { dayRangeUtc, todayInTimeZone } from "@/lib/timezone"
import { round2 } from "@/lib/ventas/totales"
import { sucursalDeLectura } from "./alcance-lista"
import { MAX_FILAS, etiquetaMetodoPago, horaLocal, unoDe } from "./comun"
import type { Herramienta } from "./tipos"

const inputSchema = z.object({})

const TIPOS: Record<string, string> = {
  COBRO_ORDEN: "Cobros de órdenes",
  ANULACION_COBRO: "Cobros de órdenes anulados",
  PAGO_FACTURA: "Pagos de remitos",
  PAGO_VENTA: "Ventas",
  ANULACION_VENTA: "Ventas anuladas",
  DEPOSITO_CUENTA: "Depósitos a cuenta",
  INGRESO_MANUAL: "Ingresos manuales",
  EGRESO_MANUAL: "Egresos manuales",
}

type Totales = ReturnType<typeof computeTotales>

/** Los totales de un tramo de caja, sin el detalle de cada movimiento. */
function resumir(t: Totales) {
  return {
    ingresos: t.totalIngresos,
    egresos: t.totalEgresos,
    neto: t.totalDia,
    ingresosEnEfectivo: t.totalIngresosEfectivo,
    egresosEnEfectivo: t.totalEgresosEfectivo,
  }
}

export const resumenCaja: Herramienta = {
  etiqueta: "Revisando la caja…",
  definicion: {
    name: "resumen_caja",
    description:
      "Cómo viene la caja: el total del día de hoy (ingresos, egresos, por método de pago y por tipo) y cada caja abierta en este momento, con quién la abrió, el saldo inicial, lo que entró y salió desde la apertura y el efectivo que tendría que haber en el cajón. Si no hay una caja abierta, lo dice. Solo informa la situación de hoy: para días anteriores o cierres pasados, sugerí la pantalla Caja. Usala para \"¿cómo viene la caja hoy?\", \"¿cuánto efectivo tiene que haber?\" o \"¿está abierta la caja?\".",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    strict: true,
  },

  // La misma puerta que la pantalla Caja (requireCajaAccess).
  async disponible({ actor }) {
    const vendedores = actor.role === "VENDEDOR" ? await resolveVendedoresManejanCaja(actor.organizationId) : false
    return hasCajaAccess(actor.role, vendedores)
  },

  async ejecutar(input, ctx) {
    inputSchema.parse(input ?? {})
    const { actor } = ctx
    if (!(await resumenCaja.disponible(ctx))) throw new Error("resumen_caja: sin permiso")

    const sucursalId = sucursalDeLectura(ctx)
    const hoy = todayInTimeZone(ctx.zonaHoraria)
    const rango = dayRangeUtc(hoy, ctx.zonaHoraria)

    let consulta: any = supabaseAdmin
      .from("sesiones_caja")
      .select(
        "id, sucursal_id, saldo_inicial, opened_at, usuario:users!sesiones_caja_usuario_apertura_id_fkey(nombre), sucursales(nombre)",
        { count: "exact" }
      )
      .eq("organization_id", actor.organizationId)
      .eq("estado", "ABIERTA")
    if (sucursalId) consulta = consulta.eq("sucursal_id", sucursalId)

    const [sesiones, movimientosHoy] = await Promise.all([
      consulta.order("opened_at", { ascending: true }).limit(MAX_FILAS),
      fetchMovimientosDia(actor.organizationId, rango.desde, rango.hasta, undefined, sucursalId),
    ])
    // Una lectura fallida no es "no hay caja abierta".
    if (sesiones.error) throw new Error(`sesiones_caja: ${sesiones.error.message}`)

    const ahora = new Date().toISOString()
    const abiertas = []
    // De a una: cada caja son siete lecturas y casi siempre hay una sola.
    for (const s of sesiones.data ?? []) {
      // Igual que el cierre: los movimientos de su sucursal desde que se abrió.
      const t = computeTotales(
        await fetchMovimientosDia(actor.organizationId, s.opened_at, ahora, undefined, s.sucursal_id)
      )
      const saldoInicial = Number(s.saldo_inicial ?? 0)
      abiertas.push({
        sucursal: unoDe<any>(s.sucursales)?.nombre ?? null,
        abiertaPor: unoDe<any>(s.usuario)?.nombre ?? null,
        abiertaDesde: `${todayInTimeZone(ctx.zonaHoraria, new Date(s.opened_at))} ${horaLocal(s.opened_at, ctx.zonaHoraria)}`,
        saldoInicial,
        desdeLaApertura: resumir(t),
        efectivoEsperado: efectivoEsperado(saldoInicial, t),
      })
    }

    const totalAbiertas = sesiones.count ?? abiertas.length
    const totalesHoy = computeTotales(movimientosHoy)
    const avisos: string[] = []
    if (totalAbiertas === 0) {
      avisos.push("No hay una caja abierta.")
      if (await orgExigeCajaAbierta(actor.organizationId)) {
        avisos.push("El negocio exige caja abierta: hasta abrirla no se puede vender ni cobrar.")
      }
    }
    if (totalAbiertas > abiertas.length) avisos.push(`Se muestran ${abiertas.length} de ${totalAbiertas} cajas abiertas.`)

    return {
      datos: {
        moneda: ctx.moneda,
        link: "/caja",
        alcance: sucursalId ? "Una sola sucursal." : "Todas las sucursales.",
        hoy: {
          fecha: hoy,
          ...resumir(totalesHoy),
          netoPorMetodo: Object.fromEntries(
            Object.entries(totalesHoy.porMetodo).map(([m, monto]) => [etiquetaMetodoPago(m), round2(monto)])
          ),
          porTipo: Object.entries(totalesHoy.porTipo).map(([tipo, d]) => ({
            tipo: TIPOS[tipo] ?? tipo,
            movimientos: d.count,
            total: d.total,
          })),
        },
        cajasAbiertas: abiertas,
        ...(avisos.length > 0 ? { aviso: avisos.join(" ") } : {}),
      },
      filas: abiertas.length,
    }
  },
}

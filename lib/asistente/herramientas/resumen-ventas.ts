import { z } from "zod"
import { hasPosAccess, resolveTecnicosOperanPos, soloVeSusVentas } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { fetchAllRows } from "@/lib/fetch-all-rows"
import { dayRangeUtc, todayInTimeZone } from "@/lib/timezone"
import { MAX_DIAS_RANGO, PERIODOS_RESUMEN, diasEntre, resolverPeriodo } from "@/lib/ventas/periodo-resumen"
import { totalNetoVenta, totalizarVentas } from "@/lib/ventas/resumen"
import { round2 } from "@/lib/ventas/totales"
import { sucursalDeLectura } from "./alcance-lista"
import { MAX_FILAS, etiquetaMetodoPago } from "./comun"
import type { Herramienta } from "./tipos"

const PERIODOS = PERIODOS_RESUMEN.filter((p) => p !== "rango")
const DESGLOSES = ["dia", "vendedor", "metodo_pago"] as const

const esDiaReal = (f: string) => {
  const d = new Date(`${f}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f
}
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(esDiaReal)

const inputSchema = z.object({
  periodo: z.enum(PERIODOS as [string, ...string[]]).optional(),
  desde: fecha.optional(),
  hasta: fecha.optional(),
  desglose: z.enum(DESGLOSES).optional(),
})

interface Grupo {
  nombre: string
  ventas: number
  total: number
}

/** Nombres de los vendedores que aparecen, siempre dentro de la organización. */
async function nombresDe(ids: string[], organizationId: string): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("id, nombre")
    .eq("organization_id", organizationId)
    .in("id", ids)
  if (error) throw new Error(`users: ${error.message}`)
  return new Map((data ?? []).map((u: { id: string; nombre: string | null }) => [u.id, u.nombre || "Sin nombre"]))
}

export const resumenVentas: Herramienta = {
  etiqueta: "Sumando las ventas…",
  definicion: {
    name: "resumen_ventas",
    description:
      "Ventas de mostrador (POS) de un período: cuántas fueron, total vendido neto de devoluciones, cobrado, pendiente de cobro y anuladas (que no suman). Opcionalmente lo desglosa por día, vendedor o método de pago. NO incluye las reparaciones: para eso usá resumen_ordenes. Quien no es administrador recibe solo sus propias ventas (lo indica el campo alcance). Si no se indica período, toma el mes en curso hasta hoy. Usala para \"¿cuánto vendimos esta semana?\", \"¿quién vendió más este mes?\" o \"¿cuánto se vendió en efectivo ayer?\".",
    input_schema: {
      type: "object",
      properties: {
        periodo: {
          type: "string",
          enum: [...PERIODOS],
          description: "Período con nombre. semana arranca el lunes; mes es el mes en curso. Se ignora si se indica desde o hasta.",
        },
        desde: { type: "string", description: "Inicio de un período a medida (YYYY-MM-DD, inclusive)." },
        hasta: { type: "string", description: "Fin de un período a medida (YYYY-MM-DD, inclusive)." },
        desglose: { type: "string", enum: [...DESGLOSES], description: "Cómo separar el total." },
      },
      additionalProperties: false,
    },
    strict: true,
  },

  // La misma puerta que la pantalla Ventas (requirePosAccess).
  async disponible({ actor }) {
    const tecnicos = actor.role === "TECNICO" ? await resolveTecnicosOperanPos(actor.organizationId) : false
    return hasPosAccess(actor.role, tecnicos)
  },

  async ejecutar(input, ctx) {
    const f = inputSchema.parse(input)
    const { actor } = ctx
    // El permiso se vuelve a mirar acá: la herramienta no depende de quién la llame.
    if (!(await resumenVentas.disponible(ctx))) throw new Error("resumen_ventas: sin permiso")

    const hoy = todayInTimeZone(ctx.zonaHoraria)
    let periodo = resolverPeriodo({ periodo: f.periodo }, hoy).actual
    if (f.desde || f.hasta) {
      const desde = f.desde ?? f.hasta!
      const hasta = f.hasta ?? (desde > hoy ? desde : hoy)
      if (desde > hasta || diasEntre(desde, hasta) > MAX_DIAS_RANGO) {
        return {
          datos: { error: "El período no es válido: tiene que empezar antes de terminar y no puede pasar de un año." },
          filas: 0,
        }
      }
      periodo = { desde, hasta }
    }

    const soloSuyas = soloVeSusVentas(actor.role)
    const sucursalId = sucursalDeLectura(ctx)
    const ventas = await fetchAllRows<any>(
      "ventas",
      "id, total, monto_abonado, estado, metodo_pago, vendedor_id, created_at, devoluciones_venta(monto_devolucion,monto_aplicado_deuda)",
      (q) => {
        let query = q
          .eq("organization_id", actor.organizationId)
          .gte("created_at", dayRangeUtc(periodo.desde, ctx.zonaHoraria).desde)
          .lte("created_at", dayRangeUtc(periodo.hasta, ctx.zonaHoraria).hasta)
        if (soloSuyas) query = query.eq("vendedor_id", actor.userId)
        if (sucursalId) query = query.eq("sucursal_id", sucursalId)
        return query
      }
    )

    const totales = totalizarVentas(ventas)
    const completadas = ventas.filter((v) => v.estado !== "ANULADA")
    const vendido = round2(completadas.reduce((s, v) => s + totalNetoVenta(v), 0))

    const datos: Record<string, unknown> = {
      moneda: ctx.moneda,
      periodo,
      alcance: soloSuyas ? "Solo las ventas del usuario que pregunta." : sucursalId ? "La sucursal elegida." : "Todas las sucursales.",
      ventas: totales.cantidad,
      totalVendido: vendido,
      devuelto: round2(totales.total - vendido),
      ticketPromedio: totales.cantidad > 0 ? round2(vendido / totales.cantidad) : 0,
      cobrado: totales.cobrado,
      pendienteDeCobro: totales.pendiente,
      anuladas: totales.anuladas,
    }

    let filas = 1
    if (f.desglose) {
      const nombres =
        f.desglose === "vendedor"
          ? await nombresDe([...new Set(completadas.map((v) => v.vendedor_id).filter(Boolean))], actor.organizationId)
          : new Map<string, string>()
      const grupos = new Map<string, Grupo>()
      for (const v of completadas) {
        // Se agrupa por id y no por nombre: dos vendedores pueden llamarse igual.
        const clave =
          f.desglose === "dia"
            ? todayInTimeZone(ctx.zonaHoraria, new Date(v.created_at))
            : f.desglose === "vendedor"
              ? (v.vendedor_id ?? "")
              : (v.metodo_pago ?? "OTRO")
        const nombre =
          f.desglose === "dia"
            ? clave
            : f.desglose === "vendedor"
              ? (nombres.get(clave) ?? "Sin vendedor")
              : etiquetaMetodoPago(clave)
        const g = grupos.get(clave) ?? { nombre, ventas: 0, total: 0 }
        g.ventas++
        g.total += totalNetoVenta(v)
        grupos.set(clave, g)
      }
      const ordenados = [...grupos.values()]
        .map((g) => ({ ...g, total: round2(g.total) }))
        .sort((a, b) => (f.desglose === "dia" ? b.nombre.localeCompare(a.nombre) : b.total - a.total))
      const mostrados = ordenados.slice(0, MAX_FILAS)
      const resto = ordenados.slice(MAX_FILAS)
      datos.desglose = { por: f.desglose, filas: mostrados }
      if (f.desglose === "metodo_pago") {
        datos.aviso = "Una venta cobrada con varios métodos cuenta entera en el primero."
      }
      if (resto.length > 0) {
        datos.aviso = `Se muestran ${mostrados.length} de ${ordenados.length} filas${f.desglose === "dia" ? " (los días más recientes)" : ""}. El resto suma ${round2(resto.reduce((s, g) => s + g.total, 0))} en ${resto.reduce((s, g) => s + g.ventas, 0)} ventas.`
      }
      filas = mostrados.length
    }

    return { datos, filas }
  },
}

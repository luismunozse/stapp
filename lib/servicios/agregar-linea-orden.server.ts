/**
 * Agrega una línea de servicio a una orden: resuelve nombre y precio (catálogo,
 * modelo, divisa) y llama a la RPC que la guarda y mueve el monto.
 *
 * Lo usan la solapa Servicios (POST /api/ordenes/[id]/servicios) y el alta de la
 * orden (POST /api/ordenes), para que las dos carguen la línea igual. No mira
 * permisos ni alcance: eso es de cada ruta.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { supabaseAdmin } from "@/lib/supabase"
import { convertirALocal, type MonedaExtranjera } from "@/lib/currency/convert"
import { conCotizacionDeOrden, cotizacionParaOrden, respuestaErrorDivisa } from "@/lib/currency/orden-divisa.server"
import { buscarVariante, leerVariantes, nombreConVariante } from "@/lib/servicios/variantes"

export const lineaServicioSchema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("catalogo"),
    servicioId: z.string().min(1),
    cantidad: z.number().int().positive("La cantidad debe ser mayor a cero"),
    precioUnitario: z.number().min(0).optional(),
    // Servicio del catálogo con precio en divisa: precio en esa divisa que gana
    // sobre el del catálogo (precioUnitario se ignora en ese caso).
    precioOrigen: z.number().min(0).optional(),
    // Variante de precio del servicio (448): su precio es el default y su
    // nombre se suma al de la línea ("Cambio de pantalla – iPhone 12").
    variante: z.string().trim().min(1).max(80).optional(),
    incluidoEnPresupuesto: z.boolean().default(false),
  }),
  z.object({
    tipo: z.literal("manual"),
    nombre: z.string().min(1, "El nombre es requerido").max(120),
    cantidad: z.number().int().positive("La cantidad debe ser mayor a cero"),
    precioUnitario: z.number().min(0, "El precio no puede ser negativo"),
    guardarEnCatalogo: z.boolean().default(false),
    incluidoEnPresupuesto: z.boolean().default(false),
    // Multimoneda S6: con moneda, precioUnitario viene en esa divisa.
    moneda: z.enum(["USD", "EUR"]).optional(),
  }),
])

export type LineaServicio = z.infer<typeof lineaServicioSchema>

type ResultadoLinea =
  | {
      ok: true
      /** Fila guardada y resultado de la sincronización, tal como los devuelve la RPC. */
      result: any
      nombre: string
      precioUnitario: number
      moneda: MonedaExtranjera | null
      precioOrigen: number | null
    }
  | { ok: false; respuesta: NextResponse }

/** Lanza si la base falla; los rechazos con motivo vuelven en `respuesta`. */
export async function agregarLineaServicio(params: {
  ordenId: string
  organizationId: string
  linea: LineaServicio
}): Promise<ResultadoLinea> {
  const { ordenId, organizationId, linea } = params

  // Snapshot de nombre y precio. Si viene del catálogo, se leen de ahí, pero
  // el precio enviado gana: el catálogo es un default, no una atadura. Esta
  // resolución queda fuera del RPC porque no es parte de la condición de
  // carrera: solo lee el catálogo, no toca la orden.
  let nombre: string
  let precioUnitario: number
  let servicioId: string | null = null
  // Divisa de la línea y su precio en esa divisa (S6); null = moneda local.
  let moneda: MonedaExtranjera | null = null
  let precioOrigen: number | null = null

  if (linea.tipo === "catalogo") {
    const { data: servicio } = await supabaseAdmin
      .from("servicios")
      .select("id, nombre, precio, moneda, variantes")
      .eq("id", linea.servicioId)
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .single()

    if (!servicio) {
      return { ok: false, respuesta: NextResponse.json({ error: "Servicio no encontrado" }, { status: 404 }) }
    }

    let precioCatalogo = Number(servicio.precio)
    nombre = servicio.nombre
    if (linea.variante) {
      const variante = buscarVariante(leerVariantes(servicio.variantes), linea.variante)
      if (!variante) {
        return {
          ok: false,
          respuesta: NextResponse.json(
            { error: `El servicio ya no tiene la variante "${linea.variante}". Volvé a abrir el formulario.` },
            { status: 400 }
          ),
        }
      }
      precioCatalogo = variante.precio
      nombre = nombreConVariante(servicio.nombre, variante.nombre)
    }

    servicioId = servicio.id
    if (servicio.moneda) {
      moneda = servicio.moneda as MonedaExtranjera
      precioOrigen = linea.precioOrigen ?? precioCatalogo
      precioUnitario = 0 // se calcula con la cotización de la orden
    } else {
      precioUnitario = linea.precioUnitario ?? precioCatalogo
    }
  } else {
    nombre = linea.nombre
    precioUnitario = linea.precioUnitario
    if (linea.moneda) {
      moneda = linea.moneda
      precioOrigen = linea.precioUnitario
    }
  }

  // Insert + suma + sincronización de costo_final en una única transacción,
  // con SELECT ... FOR UPDATE sobre la orden: ver migration 301. Antes esto
  // era un SELECT-then-decide-then-UPDATE en JS (cada llamada de supabase-js
  // es su propia transacción), lo que dejaba una condición de carrera entre
  // altas concurrentes sobre la misma orden.
  const base = {
    p_orden_id: ordenId,
    p_organization_id: organizationId,
    p_servicio_id: servicioId,
    p_nombre: nombre,
    p_cantidad: linea.cantidad,
    // Ya está dentro de una cotización de la orden: no suma aparte (421).
    p_incluido_en_presupuesto: linea.incluidoEnPresupuesto,
  }
  let result: any
  if (moneda && precioOrigen != null) {
    const cot = await cotizacionParaOrden({ ordenId, organizationId, moneda, nombre })
    if (!cot.ok) return { ok: false, respuesta: cot.respuesta }
    const origen = precioOrigen
    const divisa = moneda
    result = await conCotizacionDeOrden(cot.cotizacion, async (c) => {
      const r = await supabaseAdmin.rpc("agregar_servicio_orden", {
        ...base,
        p_precio_unitario: convertirALocal(origen, c.tipoCambio, c.unidad),
        p_moneda: divisa,
        p_precio_origen: origen,
        p_tipo_cambio: c.tipoCambio,
        p_tipo_cambio_fuente: c.fuente,
      })
      if (r.error) throw r.error
      return r.data
    })
    const enDivisa = respuestaErrorDivisa(result)
    if (enDivisa) return { ok: false, respuesta: enDivisa }
  } else {
    const r = await supabaseAdmin.rpc("agregar_servicio_orden", { ...base, p_precio_unitario: precioUnitario })
    if (r.error) throw r.error
    result = r.data
  }

  if (result?.error) {
    return { ok: false, respuesta: NextResponse.json({ error: result.error }, { status: 404 }) }
  }

  return { ok: true, result, nombre, precioUnitario, moneda, precioOrigen }
}

import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { actorDeSesion, cargarOrdenEnAlcance } from "@/lib/ordenes/alcance"
import { bloqueoLineasOrdenCerrada } from "@/lib/ordenes/lineas-orden-cerrada"
import { supabaseAdmin } from "@/lib/supabase"
import { convertirALocal, type MonedaExtranjera } from "@/lib/currency/convert"
import { conCotizacionDeOrden, cotizacionParaOrden, respuestaErrorDivisa } from "@/lib/currency/orden-divisa.server"
import { z } from "zod"
import { rejectIfPractica } from "@/lib/onboarding/practica"
import { buscarVariante, leerVariantes, nombreConVariante } from "@/lib/servicios/variantes"

const lineaSchema = z.discriminatedUnion("tipo", [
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

function lineaDTO(l: any) {
  return {
    id: l.id,
    servicioId: l.servicio_id,
    nombre: l.nombre,
    cantidad: l.cantidad,
    precioUnitario: Number(l.precio_unitario),
    incluidoEnPresupuesto: !!l.incluido_en_presupuesto,
    monedaOrigen: l.moneda_origen ?? null,
    precioOrigen: l.precio_origen == null ? null : Number(l.precio_origen),
    tipoCambio: l.tipo_cambio == null ? null : Number(l.tipo_cambio),
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, organizationId } = autenticado
    if (error) return error

    const { id: ordenId } = await params
    const parsed = lineaSchema.parse(await request.json())

    // The order must belong to the org and be within the caller's scope. The RPC below
    // only knows the organization, so this is where a service line is kept off an order
    // of another branch.
    const cargada = await cargarOrdenEnAlcance(ordenId, actorDeSesion(autenticado), "reparar", { select: "id, estado" })
    if ("error" in cargada) return cargada.error
    const cerrada = bloqueoLineasOrdenCerrada(cargada.orden.estado, autenticado.role)
    if (cerrada) return cerrada

    // After the scope check, so a practice order of another branch is "not found" too.
    const practica = await rejectIfPractica(ordenId, organizationId!)
    if (practica) return practica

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

    if (parsed.tipo === "catalogo") {
      const { data: servicio } = await supabaseAdmin
        .from("servicios")
        .select("id, nombre, precio, moneda, variantes")
        .eq("id", parsed.servicioId)
        .eq("organization_id", organizationId!)
        .is("deleted_at", null)
        .single()

      if (!servicio) {
        return NextResponse.json({ error: "Servicio no encontrado" }, { status: 404 })
      }

      let precioCatalogo = Number(servicio.precio)
      nombre = servicio.nombre
      if (parsed.variante) {
        const variante = buscarVariante(leerVariantes(servicio.variantes), parsed.variante)
        if (!variante) {
          return NextResponse.json(
            { error: `El servicio ya no tiene la variante "${parsed.variante}". Volvé a abrir el formulario.` },
            { status: 400 }
          )
        }
        precioCatalogo = variante.precio
        nombre = nombreConVariante(servicio.nombre, variante.nombre)
      }

      servicioId = servicio.id
      if (servicio.moneda) {
        moneda = servicio.moneda as MonedaExtranjera
        precioOrigen = parsed.precioOrigen ?? precioCatalogo
        precioUnitario = 0 // se calcula con la cotización de la orden
      } else {
        precioUnitario = parsed.precioUnitario ?? precioCatalogo
      }
    } else {
      nombre = parsed.nombre
      precioUnitario = parsed.precioUnitario
      if (parsed.moneda) {
        moneda = parsed.moneda
        precioOrigen = parsed.precioUnitario
      }
    }

    // Insert + suma + sincronización de costo_final en una única transacción,
    // con SELECT ... FOR UPDATE sobre la orden: ver migration 301. Antes esto
    // era un SELECT-then-decide-then-UPDATE en JS (cada llamada de supabase-js
    // es su propia transacción), lo que dejaba una condición de carrera entre
    // altas concurrentes sobre la misma orden.
    const base = {
      p_orden_id: ordenId,
      p_organization_id: organizationId!,
      p_servicio_id: servicioId,
      p_nombre: nombre,
      p_cantidad: parsed.cantidad,
      // Ya está dentro de una cotización de la orden: no suma aparte (421).
      p_incluido_en_presupuesto: parsed.incluidoEnPresupuesto,
    }
    let result: any
    if (moneda && precioOrigen != null) {
      const cot = await cotizacionParaOrden({ ordenId, organizationId: organizationId!, moneda, nombre })
      if (!cot.ok) return cot.respuesta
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
      if (enDivisa) return enDivisa
    } else {
      const r = await supabaseAdmin.rpc("agregar_servicio_orden", { ...base, p_precio_unitario: precioUnitario })
      if (r.error) throw r.error
      result = r.data
    }

    if (result?.error) {
      return NextResponse.json({ error: result.error }, { status: 404 })
    }

    // Alta oportunista en el catálogo: permite construirlo trabajando, sin
    // configuración previa. Un fallo acá no invalida la línea ya creada.
    if (parsed.tipo === "manual" && parsed.guardarEnCatalogo) {
      const { error: catalogoError } = await supabaseAdmin.from("servicios").insert({
        organization_id: organizationId!,
        codigo: `SRV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        nombre,
        precio: moneda ? precioOrigen : precioUnitario,
        moneda,
      })
      if (catalogoError) console.error("Error guardando en catalogo:", catalogoError)
    }

    // El DTO se arma con la fila que devuelve el RPC (persistida), no con las
    // variables locales del request: precio_unitario es DECIMAL(10,2) y
    // Postgres redondea al guardar, asi que el request y la fila pueden
    // divergir en los decimales (ver comentario en agregar_servicio_orden).
    return NextResponse.json(
      {
        servicio: lineaDTO(result),
        campoSincronizado: result.campoSincronizado ?? null,
        montoActualizado: result.montoActualizado ?? false,
        costoFinalActualizado: result.costoFinalActualizado,
        sumaServicios: result.sumaServicios,
      },
      { status: 201 }
    )
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error adding servicio a orden:", err)
    return NextResponse.json({ error: "Error al agregar el servicio" }, { status: 500 })
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, organizationId } = autenticado
    if (error) return error

    const { id: ordenId } = await params
    const servicioOrdenId = new URL(request.url).searchParams.get("servicioOrdenId")

    if (!servicioOrdenId) {
      return NextResponse.json({ error: "Falta servicioOrdenId" }, { status: 400 })
    }

    // The order must belong to the org and be within the caller's scope
    const cargada = await cargarOrdenEnAlcance(ordenId, actorDeSesion(autenticado), "reparar", { select: "id, estado" })
    if ("error" in cargada) return cargada.error
    const cerrada = bloqueoLineasOrdenCerrada(cargada.orden.estado, autenticado.role)
    if (cerrada) return cerrada

    // Delete + suma + sincronización de costo_final en una única transacción,
    // con SELECT ... FOR UPDATE sobre la orden: ver migration 301.
    const { data: result, error: rpcError } = await supabaseAdmin.rpc(
      "eliminar_servicio_orden",
      {
        p_orden_id: ordenId,
        p_organization_id: organizationId!,
        p_servicio_orden_id: servicioOrdenId,
      }
    )

    if (rpcError) throw rpcError

    if (result?.error) {
      return NextResponse.json({ error: result.error }, { status: 404 })
    }

    return NextResponse.json({
      campoSincronizado: result.campoSincronizado ?? null,
      montoActualizado: result.montoActualizado ?? false,
      costoFinalActualizado: result.costoFinalActualizado,
      sumaServicios: result.sumaServicios,
    })
  } catch (err) {
    console.error("Error deleting servicio de orden:", err)
    return NextResponse.json({ error: "Error al eliminar el servicio" }, { status: 500 })
  }
}

/**
 * "Aplicar al total": escribe servicios + repuestos (migracion 420) en el monto vivo de la orden
 * (presupuesto antes de APROBADO, costo_final desde APROBADO).
 *
 * Va por un RPC dedicado y NO por el PUT de /api/ordenes/[id] a proposito: ese
 * PUT auto-transiciona la orden a PRESUPUESTADO al escribir presupuesto
 * (route.ts:345-348) y encola la notificacion al cliente (:505). Aplicar un
 * monto calculado no es presupuestar: cambiar de estado y avisarle al cliente
 * siguen siendo actos explicitos del operador.
 *
 * El RPC rechaza dejar costo_final por debajo de total_cobrado, que es la guarda
 * que evita que estado_cobro pase a COBRADO y la deuda desaparezca.
 *
 * Con `{ servicioOrdenId, incluidoEnPresupuesto }` en el cuerpo, en cambio,
 * marca si esa línea ya está dentro de la cotización de la orden o suma aparte
 * al cobro (migración 421). Mueve el monto con la misma regla que el alta.
 */
const marcarIncluidoSchema = z.object({
  servicioOrdenId: z.string().min(1),
  incluidoEnPresupuesto: z.boolean(),
})

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, organizationId } = autenticado
    if (error) return error

    const { id: ordenId } = await params
    // Sin cuerpo (lo que manda "Aplicar al total") el JSON no parsea: es null.
    const body = await request.json().catch(() => null)
    const marcar = body && "servicioOrdenId" in body ? marcarIncluidoSchema.safeParse(body) : null
    if (marcar && !marcar.success) {
      return NextResponse.json({ error: marcar.error.issues[0].message }, { status: 400 })
    }

    // The order must belong to the org and be within the caller's scope
    const cargada = await cargarOrdenEnAlcance(ordenId, actorDeSesion(autenticado), "reparar", { select: "id, estado" })
    if ("error" in cargada) return cargada.error
    const cerrada = bloqueoLineasOrdenCerrada(cargada.orden.estado, autenticado.role)
    if (cerrada) return cerrada

    // After the scope check, so a practice order of another branch is "not found" too.
    const practica = await rejectIfPractica(ordenId, organizationId!)
    if (practica) return practica

    if (marcar?.success) {
      const { data: result, error: rpcError } = await supabaseAdmin.rpc(
        "marcar_servicio_incluido_presupuesto",
        {
          p_orden_id: ordenId,
          p_organization_id: organizationId!,
          p_servicio_orden_id: marcar.data.servicioOrdenId,
          p_incluido: marcar.data.incluidoEnPresupuesto,
        }
      )
      if (rpcError) throw rpcError
      if (result?.error) {
        return NextResponse.json({ error: result.error }, { status: 404 })
      }
      return NextResponse.json({
        campoSincronizado: result.campoSincronizado ?? null,
        montoActualizado: result.montoActualizado ?? false,
      })
    }

    const { data: result, error: rpcError } = await supabaseAdmin.rpc(
      "aplicar_monto_servicios_orden",
      {
        p_orden_id: ordenId,
        p_organization_id: organizationId!,
      }
    )

    if (rpcError) throw rpcError

    if (result?.error) {
      const noEncontrada = result.error === "Orden no encontrada"
      return NextResponse.json({ error: result.error }, { status: noEncontrada ? 404 : 400 })
    }

    return NextResponse.json({
      campoSincronizado: result.campoSincronizado,
      monto: result.monto,
    })
  } catch (err) {
    console.error("Error aplicando el monto de servicios:", err)
    return NextResponse.json({ error: "Error al aplicar el total" }, { status: 500 })
  }
}

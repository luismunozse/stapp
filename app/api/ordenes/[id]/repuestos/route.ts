import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { actorDeSesion, cargarOrdenEnAlcance } from "@/lib/ordenes/alcance"
import { bloqueoLineasOrdenCerrada } from "@/lib/ordenes/lineas-orden-cerrada"
import { supabaseAdmin } from "@/lib/supabase"
import { rechazarItemsEnDivisa } from "@/lib/currency/bloqueo-divisa.server"
import { z } from "zod"
import { rejectIfPractica } from "@/lib/onboarding/practica"

// Schema para repuesto de inventario
const repuestoInventarioSchema = z.object({
  tipo: z.literal("inventario"),
  inventarioId: z.string().min(1),
  cantidad: z.number().int().min(1),
  incluidoEnPresupuesto: z.boolean().default(false),
})

// Schema para repuesto manual.
// precioUnitario es el COSTO (lo que pagó el taller) y precioVentaUnitario lo
// que se le cobra al cliente. Sin los dos números el reporte de rentabilidad
// muestra margen cero para todo repuesto cargado a mano.
const repuestoManualSchema = z.object({
  tipo: z.literal("manual"),
  nombre: z.string().min(1, "El nombre es requerido"),
  cantidad: z.number().int().min(1),
  precioUnitario: z.number().min(0, "El costo debe ser mayor o igual a 0"),
  precioVentaUnitario: z
    .number()
    .min(0, "El precio de venta debe ser mayor o igual a 0")
    .optional(),
  incluidoEnPresupuesto: z.boolean().default(false),
})

// Schema combinado
const repuestoSchema = z.discriminatedUnion("tipo", [
  repuestoInventarioSchema,
  repuestoManualSchema,
])

// Edición de un repuesto ya cargado: la cantidad, o si ya está dentro de la
// cotización de la orden (migración 421; el trigger mueve el monto).
const cantidadPatchSchema = z.object({
  cantidad: z.number().int().min(1, "La cantidad debe ser al menos 1"),
})
const incluidoPatchSchema = z.object({
  incluidoEnPresupuesto: z.boolean(),
})

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, organizationId } = autenticado
    if (error) return error

    const { id: ordenId } = await params
    const body = await request.json()
    const data = repuestoSchema.parse(body)

    // The order must belong to the org and be within the caller's scope. The stock
    // is taken from the branch that works the order, so nothing is added to one that
    // is out of scope.
    const cargada = await cargarOrdenEnAlcance(ordenId, actorDeSesion(autenticado), "reparar", { select: "id, estado" })
    if ("error" in cargada) return cargada.error
    const cerrada = bloqueoLineasOrdenCerrada(cargada.orden.estado, autenticado.role)
    if (cerrada) return cerrada

    // After the scope check, so a practice order of another branch is "not found" too.
    const practica = await rejectIfPractica(ordenId, organizationId!)
    if (practica) return practica

    if (data.tipo === "inventario") {
      // Verificar que el item pertenece a la organización
      const { data: itemCheck } = await supabaseAdmin
        .from("inventario")
        .select("id")
        .eq("id", data.inventarioId)
        .eq("organization_id", organizationId!)
        .single()

      if (!itemCheck) {
        return NextResponse.json({ error: "Item no encontrado" }, { status: 404 })
      }

      const enDivisa = await rechazarItemsEnDivisa({
        organizationId: organizationId!,
        inventarioIds: [data.inventarioId],
      })
      if (enDivisa) return enDivisa

      // Usar función atómica para insertar repuesto y decrementar stock
      const { data: result, error: rpcError } = await supabaseAdmin.rpc(
        "add_repuesto_inventario",
        {
          p_orden_id: ordenId,
          p_inventario_id: data.inventarioId,
          p_cantidad: data.cantidad,
        }
      )

      if (rpcError) throw rpcError

      if (result?.error) {
        return NextResponse.json(
          { error: result.error },
          { status: result.error === "Stock insuficiente" ? 400 : 404 }
        )
      }
      // El RPC de stock no conoce la marca: se pone después. Entre las dos
      // escrituras el trigger suma el repuesto y luego lo resta, así que el
      // monto final es el mismo que si hubiera entrado marcado (421).
      if (data.incluidoEnPresupuesto && result?.id) {
        const { error: marcaError } = await supabaseAdmin
          .from("repuestos_orden")
          .update({ incluido_en_presupuesto: true })
          .eq("id", result.id)
          .eq("orden_id", ordenId)
        if (marcaError) throw marcaError
      }
    } else {
      // Repuesto manual (sin inventario). Si no se informa precio de venta, se
      // usa el costo: es lo que hacía el sistema antes de la migración 286 y
      // evita cobrar 0 por un repuesto real.
      const { error: insertError } = await supabaseAdmin.from("repuestos_orden").insert({
        orden_id: ordenId,
        nombre: data.nombre,
        cantidad: data.cantidad,
        precio_unitario: data.precioUnitario,
        precio_venta_unitario: data.precioVentaUnitario ?? data.precioUnitario,
        incluido_en_presupuesto: data.incluidoEnPresupuesto,
      })
      // Sin esto la ruta respondía 201 aunque el repuesto no se hubiera guardado.
      if (insertError) throw insertError
    }

    return NextResponse.json({ success: true }, { status: 201 })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error adding repuesto:", error)
    return NextResponse.json(
      { error: "Error al agregar repuesto" },
      { status: 500 }
    )
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, userId } = autenticado
    if (error) return error

    const { id: ordenId } = await params
    const { searchParams } = new URL(request.url)
    const repuestoId = searchParams.get("repuestoId")

    if (!repuestoId) {
      return NextResponse.json({ error: "ID de repuesto requerido" }, { status: 400 })
    }

    const body = await request.json()
    const marca = body && typeof body === "object" && "incluidoEnPresupuesto" in body
      ? incluidoPatchSchema.parse(body)
      : null
    const data = marca ? null : cantidadPatchSchema.parse(body)

    // The order must belong to the org and be within the caller's scope
    const cargada = await cargarOrdenEnAlcance(ordenId, actorDeSesion(autenticado), "reparar", { select: "id, estado" })
    if ("error" in cargada) return cargada.error
    const cerrada = bloqueoLineasOrdenCerrada(cargada.orden.estado, autenticado.role)
    if (cerrada) return cerrada

    // Verificar que el repuesto es de ESTA orden: sin esto, un repuestoId de
    // otra orden de la misma org pasaría el chequeo anterior.
    const { data: repuesto } = await supabaseAdmin
      .from("repuestos_orden")
      .select("id, orden_id")
      .eq("id", repuestoId)
      .single()

    if (!repuesto || repuesto.orden_id !== ordenId) {
      return NextResponse.json({ error: "Repuesto no encontrado" }, { status: 404 })
    }

    if (marca) {
      // Solo cambia lo que suma al cobro, no el stock: el trigger de la 421
      // mueve el monto de la orden con la regla de siempre.
      const { error: marcaError } = await supabaseAdmin
        .from("repuestos_orden")
        .update({ incluido_en_presupuesto: marca.incluidoEnPresupuesto })
        .eq("id", repuestoId)
        .eq("orden_id", ordenId)
      if (marcaError) throw marcaError
      return NextResponse.json({ success: true, incluidoEnPresupuesto: marca.incluidoEnPresupuesto })
    }

    if (!data) return NextResponse.json({ error: "Cantidad requerida" }, { status: 400 })

    // El RPC ajusta sólo el delta de reserva y valida el estado de la orden.
    const { data: result, error: rpcError } = await supabaseAdmin.rpc(
      "update_repuesto_cantidad",
      {
        p_repuesto_id: repuestoId,
        p_cantidad_nueva: data.cantidad,
        p_user_id: userId,
      }
    )

    if (rpcError) throw rpcError

    if (result?.error) {
      const status =
        result.code === "ORDEN_CERRADA" ? 409 :
        result.code === "STOCK_INSUFICIENTE" ? 400 :
        404
      return NextResponse.json({ error: result.error, code: result.code }, { status })
    }

    return NextResponse.json({ success: true, cantidad: data.cantidad })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0].message }, { status: 400 })
    }
    console.error("Error updating repuesto cantidad:", error)
    return NextResponse.json(
      { error: "Error al actualizar la cantidad" },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error } = autenticado
    if (error) return error

    const { id: ordenId } = await params
    const { searchParams } = new URL(request.url)
    const repuestoId = searchParams.get("repuestoId")

    if (!repuestoId) {
      return NextResponse.json({ error: "ID de repuesto requerido" }, { status: 400 })
    }

    // The order must belong to the org and be within the caller's scope
    const cargada = await cargarOrdenEnAlcance(ordenId, actorDeSesion(autenticado), "reparar", { select: "id, estado" })
    if ("error" in cargada) return cargada.error
    const cerrada = bloqueoLineasOrdenCerrada(cargada.orden.estado, autenticado.role)
    if (cerrada) return cerrada

    // Obtener el repuesto
    const { data: repuesto, error: repuestoError } = await supabaseAdmin
      .from("repuestos_orden")
      .select("id, orden_id, inventario_id, cantidad")
      .eq("id", repuestoId)
      .single()

    if (repuestoError || !repuesto || repuesto.orden_id !== ordenId) {
      return NextResponse.json({ error: "Repuesto no encontrado" }, { status: 404 })
    }

    // Usar función atómica para eliminar repuesto y restaurar stock
    const { data: result, error: rpcError } = await supabaseAdmin.rpc(
      "remove_repuesto_inventario",
      { p_repuesto_id: repuestoId }
    )

    if (rpcError) throw rpcError

    if (result?.error) {
      return NextResponse.json({ error: result.error }, { status: 404 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error removing repuesto:", error)
    return NextResponse.json(
      { error: "Error al eliminar repuesto" },
      { status: 500 }
    )
  }
}

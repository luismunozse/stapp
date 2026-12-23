import { NextResponse } from "next/server"
import { fotoDivisa } from "@/lib/currency/presupuesto-divisa"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { cotizacionEnAlcance, resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { getNextQuoteNumber } from "@/lib/counters"
import { hasPlanFeature } from "@/lib/subscriptions"
import { randomBytes } from "crypto"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const hasCotizaciones = await hasPlanFeature(organizationId!, "cotizaciones_online")
    if (!hasCotizaciones) {
      return NextResponse.json(
        { error: "Las cotizaciones requieren el plan Profesional", code: "FEATURE_REQUIRED", feature: "cotizaciones_online" },
        { status: 403 }
      )
    }

    const { id } = await params

    // Fetch source cotizacion with items
    const { data: source, error: fetchError } = await supabaseAdmin
      .from("cotizaciones")
      .select(`
        *,
        ordenes_servicio!cotizaciones_orden_id_fkey (id, sucursal_id, tecnico_id),
        items_cotizacion (*)
      `)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .single()

    // Out of the caller's branch scope = same answer as a missing quote, before a
    // number is taken or anything is copied.
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    if (fetchError || !source || !cotizacionEnAlcance(alcance, source)) {
      return NextResponse.json(
        { error: "Cotización no encontrada" },
        { status: 404 }
      )
    }

    // TECNICO sólo puede duplicar cotizaciones creadas por él mismo
    if (role === "TECNICO" && source.created_by !== userId) {
      return NextResponse.json(
        { error: "No autorizado para duplicar esta cotización" },
        { status: 403 }
      )
    }

    // Get org config for default validity days
    const { data: orgConfig } = await supabaseAdmin
      .from("organizations")
      .select("cotizacion_validez_dias")
      .eq("id", organizationId!)
      .single()

    const validezDias = orgConfig?.cotizacion_validez_dias || 30
    const fechaVencimiento = new Date()
    fechaVencimiento.setDate(fechaVencimiento.getDate() + validezDias)

    // Generate new number and token
    const numeroCotizacion = await getNextQuoteNumber(organizationId!)
    const publicToken = randomBytes(16).toString("hex")

    // Multimoneda S7: con líneas en divisa, la copia conserva la cotización y los importes del
    // original (la foto va línea por línea, más abajo).
    const enDivisa = (source.items_cotizacion || []).some((i: any) => i.moneda_origen)

    // Create the duplicate cotizacion
    const { data: newCotizacion, error: createError } = await supabaseAdmin
      .from("cotizaciones")
      .insert({
        organization_id: organizationId,
        cliente_id: source.cliente_id,
        sector_id: source.sector_id,
        orden_id: null, // duplicates are standalone
        // Un pedido del catálogo es PRESUPUESTO sin equipo y la copia pierde su
        // origen: queda como ORDEN para poder convertirla en venta.
        tipo: source.tipo === "PRESUPUESTO" && source.equipo_snapshot ? "PRESUPUESTO" : "ORDEN",
        equipo_snapshot: source.equipo_snapshot ?? null,
        checklist_snapshot: source.checklist_snapshot ?? null,
        numero_cotizacion: numeroCotizacion,
        public_token: publicToken,
        estado: "BORRADOR",
        notas: source.notas,
        terminos: source.terminos,
        fecha_vencimiento: fechaVencimiento.toISOString(),
        descuento_global_tipo: source.descuento_global_tipo,
        descuento_global_valor: source.descuento_global_valor,
        iva_porcentaje: source.iva_porcentaje,
        // Un duplicado de un informe tecnico tiene que seguir siendo un
        // informe: sin estas cuatro columnas, la copia queda con 0 items y
        // veredicto NULL, lo que la vuelve un documento que no se puede
        // guardar (el form manda items: []) ni corregir, pero si se puede
        // enviar en blanco a un cliente.
        veredicto: source.veredicto,
        diagnostico_tecnico: source.diagnostico_tecnico,
        causa_dano: source.causa_dano,
        presentado_ante: source.presentado_ante,
        subtotal: source.subtotal,
        iva: source.iva,
        total: source.total,
        ...(enDivisa
          ? {
              tipo_cambio: source.tipo_cambio,
              tipo_cambio_fuente: source.tipo_cambio_fuente ?? null,
              tipo_cambio_en: source.tipo_cambio_en ?? null,
            }
          : {}),
        created_by: userId,
      })
      .select()
      .single()

    if (createError) throw createError

    // Duplicate items
    const items = source.items_cotizacion || []
    if (items.length > 0) {
      const { error: itemsError } = await supabaseAdmin
        .from("items_cotizacion")
        .insert(
          items.map((item: any) => ({
            cotizacion_id: newCotizacion.id,
            descripcion: item.descripcion,
            cantidad: item.cantidad,
            precio_unitario: item.precio_unitario,
            subtotal: item.subtotal,
            unidad: item.unidad || "Unidad",
            descuento_tipo: item.descuento_tipo || "porcentaje",
            descuento_valor: item.descuento_valor || 0,
            // Copiar fielmente links y snapshots del item origen para no perder
            // inventario (reserva/descuento de stock al ACEPTAR/convertir),
            // costo histórico (margen) ni la disclosure de repuesto.
            inventario_id: item.inventario_id ?? null,
            costo_unitario: item.costo_unitario ?? null,
            tipo_repuesto: item.tipo_repuesto || "NO_APLICA",
            catalogo_item_id: item.catalogo_item_id ?? null,
            ...(item.clase ? { clase: item.clase } : {}),
            servicio_id: item.servicio_id ?? null,
            ...(item.moneda_origen ? fotoDivisa(item) : {}),
          }))
        )

      if (itemsError) {
        // Cleanup on failure
        await supabaseAdmin.from("cotizaciones").delete().eq("id", newCotizacion.id)
        throw itemsError
      }
    }

    return NextResponse.json(
      { id: newCotizacion.id, numeroCotizacion },
      { status: 201 }
    )
  } catch (error) {
    console.error("Error duplicating cotizacion:", error)
    return NextResponse.json(
      { error: "Error al duplicar cotización" },
      { status: 500 }
    )
  }
}

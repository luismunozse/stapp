/**
 * Multimoneda S7, "Cambiar cotización" de un presupuesto (REQ-5.3).
 *
 * POST { modo: "HOY" | "MANUAL", tipoCambio?, motivo?, vistaPrevia? }
 *   - HOY: la cotización vigente de la organización.
 *   - MANUAL: un valor con motivo obligatorio.
 *   - vistaPrevia: devuelve antes/después sin tocar nada.
 * Solo en BORRADOR y ENVIADA. Recalcula todas las líneas en divisa desde su precio de origen, y
 * con ellas el total del presupuesto (y el de su orden, si tiene).
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { hasPlanFeature } from "@/lib/subscriptions"
import { cotizacionEnAlcance, resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { rejectIfPractica } from "@/lib/onboarding/practica"
import { unidadRedondeo, validarTipoCambio } from "@/lib/currency/convert"
import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { recotizarLineas, respuestaRecotizar } from "@/lib/currency/recotizar-orden"
import { totalPresupuesto } from "@/lib/currency/presupuesto-divisa"

const bodySchema = z.object({
  modo: z.enum(["HOY", "MANUAL"]),
  tipoCambio: z.union([z.number(), z.string()]).optional(),
  motivo: z.string().max(300).optional(),
  vistaPrevia: z.boolean().optional(),
})

type ConAlcance = Parameters<typeof cotizacionEnAlcance>[1]

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const hasCotizaciones = await hasPlanFeature(organizationId!, "cotizaciones_online")
    if (!hasCotizaciones) {
      return NextResponse.json(
        { error: "Los presupuestos requieren el plan Profesional", code: "FEATURE_REQUIRED", feature: "cotizaciones_online" },
        { status: 403 }
      )
    }

    const { id } = await params
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 })
    }
    const body = parsed.data

    const { data: presupuesto, error: fetchError } = await supabaseAdmin
      .from("cotizaciones")
      .select(
        "id, estado, created_by, orden_id, venta_id, convertida_a_orden_id, reemplazada_por, tipo_cambio, descuento_global_tipo, descuento_global_valor, iva_porcentaje, items_cotizacion(id, descripcion, cantidad, precio_unitario, descuento_tipo, descuento_valor, moneda_origen, precio_origen), ordenes_servicio!cotizaciones_orden_id_fkey(id, sucursal_id, tecnico_id)"
      )
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .single()

    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    if (fetchError || !presupuesto || !cotizacionEnAlcance(alcance, presupuesto as ConAlcance)) {
      return NextResponse.json({ error: "Presupuesto no encontrado" }, { status: 404 })
    }
    // Mismo límite que al editarlo.
    if (role === "TECNICO" && presupuesto.created_by !== userId) {
      return NextResponse.json({ error: "No autorizado para editar este presupuesto" }, { status: 403 })
    }
    if (presupuesto.orden_id) {
      const practica = await rejectIfPractica(presupuesto.orden_id, organizationId!)
      if (practica) return practica
    }

    if (
      !["BORRADOR", "ENVIADA"].includes(presupuesto.estado) ||
      presupuesto.venta_id ||
      presupuesto.convertida_a_orden_id ||
      presupuesto.reemplazada_por
    ) {
      return NextResponse.json(
        { error: "El presupuesto ya está cerrado: la cotización no se puede cambiar.", code: "ESTADO" },
        { status: 409 }
      )
    }

    const { config } = await cargarConfigMoneda(organizationId!)
    if (!config.habilitada) {
      return NextResponse.json({ error: "La moneda extranjera está deshabilitada.", code: "DESHABILITADA" }, { status: 409 })
    }

    const items = (presupuesto.items_cotizacion ?? []) as any[]
    const lineas = items
      .filter((i) => i.moneda_origen)
      .map((i) => ({
        id: i.id as string,
        moneda: i.moneda_origen as "USD" | "EUR",
        nombre: i.descripcion as string,
        cantidad: Number(i.cantidad),
        precioOrigen: Number(i.precio_origen),
        precioLocal: Number(i.precio_unitario),
      }))
    if (lineas.length === 0) {
      return NextResponse.json({ error: "El presupuesto no tiene líneas en divisa.", code: "SIN_LINEAS" }, { status: 409 })
    }
    const moneda = lineas[0].moneda

    // Cotización nueva
    let tipoCambio: number
    let fuente: string
    if (body.modo === "MANUAL") {
      const v = validarTipoCambio(body.tipoCambio)
      if (!v.ok) return NextResponse.json({ error: v.error, code: "COTIZACION_INVALIDA" }, { status: 400 })
      if (!body.vistaPrevia && !body.motivo?.trim()) {
        return NextResponse.json({ error: "Indicá el motivo de la cotización manual.", code: "MOTIVO" }, { status: 400 })
      }
      tipoCambio = v.valor
      fuente = "MANUAL"
    } else {
      // La del día es de la divisa que la organización usa hoy: no sirve para líneas en otra.
      if (moneda !== config.monedaExtranjera) {
        return NextResponse.json(
          { error: `Las líneas están en ${moneda}, que ya no es la divisa de la organización. Cargá un valor manual.`, code: "OTRA_DIVISA" },
          { status: 409 }
        )
      }
      const tc = await resolverTipoCambio(organizationId!)
      if (!tc.disponible) {
        return NextResponse.json(
          { error: `No hay cotización de ${moneda} disponible. Cargá una manual.`, code: "SIN_COTIZACION" },
          { status: 409 }
        )
      }
      tipoCambio = tc.valor
      fuente = tc.fuente
    }

    const vista = recotizarLineas(lineas, tipoCambio, unidadRedondeo(config.redondeoConversion, config.monedaLocal))
    if (vista.lineas.some((l) => !(l.precioLocalNuevo > 0 && l.precioLocalNuevo < 1e8))) {
      return NextResponse.json(
        { error: "Con esa cotización hay líneas que quedan en 0 o con un importe demasiado grande.", code: "COTIZACION_INVALIDA" },
        { status: 400 }
      )
    }
    const tipoCambioAnterior = presupuesto.tipo_cambio == null ? null : Number(presupuesto.tipo_cambio)

    if (body.vistaPrevia) {
      const nuevos = new Map(vista.lineas.map((l) => [l.id, l.precioLocalNuevo]))
      const total = (precio: (i: any) => number) =>
        totalPresupuesto(
          items.map((i) => ({
            cantidad: Number(i.cantidad),
            precioUnitario: precio(i),
            descuentoTipo: i.descuento_tipo,
            descuentoValor: Number(i.descuento_valor) || 0,
          })),
          {
            descuentoGlobalTipo: presupuesto.descuento_global_tipo,
            descuentoGlobalValor: Number(presupuesto.descuento_global_valor) || 0,
            ivaPorcentaje: Number(presupuesto.iva_porcentaje) || 0,
          }
        )
      return NextResponse.json({
        ...vista,
        moneda,
        tipoCambioAnterior,
        tipoCambio,
        fuente,
        totalAnterior: total((i) => Number(i.precio_unitario)),
        totalNuevo: total((i) => nuevos.get(i.id) ?? Number(i.precio_unitario)),
      })
    }

    const { data: result, error: rpcError } = await supabaseAdmin.rpc("recotizar_cotizacion", {
      p_cotizacion_id: id,
      p_organization_id: organizationId!,
      p_tipo_cambio_anterior: tipoCambioAnterior,
      p_tipo_cambio_nuevo: tipoCambio,
      p_tipo_cambio_fuente: fuente,
      p_modo: body.modo,
      p_motivo: body.motivo?.trim() || null,
      p_usuario_id: userId,
      p_lineas: vista.lineas.map((l) => ({ id: l.id, precio_local: l.precioLocalNuevo })),
    })
    if (rpcError) throw rpcError
    if (result?.error) {
      return NextResponse.json({ error: result.error, code: result.code }, respuestaRecotizar(result.code))
    }

    return NextResponse.json({
      success: true,
      tipoCambio,
      fuente,
      totalAnterior: result.totalAnterior == null ? null : Number(result.totalAnterior),
      totalNuevo: result.totalNuevo == null ? null : Number(result.totalNuevo),
      lineas: result.lineas,
    })
  } catch (err) {
    console.error("Error cambiando la cotización del presupuesto:", err)
    return NextResponse.json({ error: "Error al cambiar la cotización" }, { status: 500 })
  }
}

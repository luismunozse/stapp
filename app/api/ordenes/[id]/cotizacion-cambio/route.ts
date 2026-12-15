/**
 * Multimoneda S6, "Cambiar cotización" de una orden (REQ-4.5).
 *
 * POST { modo: "HOY" | "MANUAL", tipoCambio?, motivo?, vistaPrevia? }
 *   - HOY: la cotización vigente de la organización.
 *   - MANUAL: un valor con motivo obligatorio.
 *   - vistaPrevia: devuelve antes/después sin tocar nada.
 * Recalcula todas las líneas en divisa desde su precio de origen. Los cobros ya registrados no
 * cambian; cambia el saldo.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAuth } from "@/lib/auth-utils"
import { actorDeSesion, cargarOrdenEnAlcance } from "@/lib/ordenes/alcance"
import { bloqueoLineasOrdenCerrada } from "@/lib/ordenes/lineas-orden-cerrada"
import { rejectIfPractica } from "@/lib/onboarding/practica"
import { supabaseAdmin } from "@/lib/supabase"
import { unidadRedondeo, validarTipoCambio } from "@/lib/currency/convert"
import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { recotizarLineas, respuestaRecotizar, type LineaDivisaOrden } from "@/lib/currency/recotizar-orden"

const bodySchema = z.object({
  modo: z.enum(["HOY", "MANUAL"]),
  tipoCambio: z.union([z.number(), z.string()]).optional(),
  motivo: z.string().max(300).optional(),
  vistaPrevia: z.boolean().optional(),
})

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const autenticado = await requireAuth()
    const { error, organizationId, userId } = autenticado
    if (error) return error

    const { id: ordenId } = await params
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 })
    }
    const body = parsed.data

    const cargada = await cargarOrdenEnAlcance(ordenId, actorDeSesion(autenticado), "reparar", {
      select: "id, estado, tipo_cambio, tipo_cambio_fuente",
    })
    if ("error" in cargada) return cargada.error
    const cerrada = bloqueoLineasOrdenCerrada(cargada.orden.estado, autenticado.role)
    if (cerrada) return cerrada

    const practica = await rejectIfPractica(ordenId, organizationId!)
    if (practica) return practica

    const { config } = await cargarConfigMoneda(organizationId!)
    if (!config.habilitada) {
      return NextResponse.json({ error: "La moneda extranjera está deshabilitada.", code: "DESHABILITADA" }, { status: 409 })
    }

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
      const tc = await resolverTipoCambio(organizationId!)
      if (!tc.disponible) {
        return NextResponse.json(
          { error: `No hay cotización de ${config.monedaExtranjera} disponible. Cargá una manual.`, code: "SIN_COTIZACION" },
          { status: 409 }
        )
      }
      tipoCambio = tc.valor
      fuente = tc.fuente
    }

    // Líneas en divisa de la orden
    const [rep, srv] = await Promise.all([
      supabaseAdmin
        .from("repuestos_orden")
        .select("id, nombre, cantidad, precio_origen, precio_venta_unitario, inventario:inventario_id(nombre)")
        .eq("orden_id", ordenId)
        .not("moneda_origen", "is", null),
      supabaseAdmin
        .from("servicios_orden")
        .select("id, nombre, cantidad, precio_origen, precio_unitario")
        .eq("orden_id", ordenId)
        .not("moneda_origen", "is", null),
    ])
    if (rep.error) throw rep.error
    if (srv.error) throw srv.error

    const lineas: LineaDivisaOrden[] = [
      ...(rep.data ?? []).map((r: any) => ({
        tabla: "repuesto" as const,
        id: r.id,
        nombre: r.nombre ?? r.inventario?.nombre ?? "Repuesto",
        cantidad: Number(r.cantidad),
        precioOrigen: Number(r.precio_origen),
        precioLocal: Number(r.precio_venta_unitario ?? 0),
      })),
      ...(srv.data ?? []).map((s: any) => ({
        tabla: "servicio" as const,
        id: s.id,
        nombre: s.nombre,
        cantidad: Number(s.cantidad),
        precioOrigen: Number(s.precio_origen),
        precioLocal: Number(s.precio_unitario ?? 0),
      })),
    ]
    if (lineas.length === 0) {
      return NextResponse.json({ error: "La orden no tiene líneas en divisa.", code: "SIN_LINEAS" }, { status: 409 })
    }

    const unidad = unidadRedondeo(config.redondeoConversion, config.monedaLocal)
    const vista = recotizarLineas(lineas, tipoCambio, unidad)
    const tipoCambioAnterior = cargada.orden.tipo_cambio == null ? null : Number(cargada.orden.tipo_cambio)

    if (body.vistaPrevia) {
      return NextResponse.json({
        moneda: config.monedaExtranjera,
        tipoCambioAnterior,
        tipoCambio,
        fuente,
        ...vista,
      })
    }

    const { data: result, error: rpcError } = await supabaseAdmin.rpc("recotizar_orden", {
      p_orden_id: ordenId,
      p_organization_id: organizationId!,
      p_tipo_cambio_anterior: tipoCambioAnterior,
      p_tipo_cambio_nuevo: tipoCambio,
      p_tipo_cambio_fuente: fuente,
      p_modo: body.modo,
      p_motivo: body.motivo?.trim() || null,
      p_usuario_id: userId,
      p_lineas: vista.lineas.map((l) => ({ tabla: l.tabla, id: l.id, precio_local: l.precioLocalNuevo })),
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
    console.error("Error cambiando la cotización de la orden:", err)
    return NextResponse.json({ error: "Error al cambiar la cotización" }, { status: 500 })
  }
}

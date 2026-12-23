import { NextResponse } from "next/server"
import { requireCotizacionCobroAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaEscritura } from "@/lib/sucursal"
import { cotizacionEnAlcance, resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { z } from "zod"
import { bloqueoCajaCerrada } from "@/lib/caja/sesion-abierta"

const convertSchema = z.object({
  metodoPago: z.enum([
    "EFECTIVO", "TRANSFERENCIA", "TARJETA_DEBITO",
    "TARJETA_CREDITO", "MERCADOPAGO", "CUENTA_CORRIENTE", "OTRO"
  ]),
  observaciones: z.string().optional(),
  items: z.array(z.object({
    cotizacionItemId: z.string(),
    diasGarantia: z.number().int().min(0).default(0),
    inventarioId: z.string().nullable().optional(),
  })).min(1),
})

// Returns true when the RPC error indicates the function does not exist yet
// (migration 246 not applied). Falls back to two-step JS path.
function isFunctionMissingError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  const e = err as Record<string, unknown>
  const code = String(e.code ?? "")
  const msg = String(e.message ?? "").toLowerCase()
  return (
    code === "PGRST202" ||
    code === "42883" ||
    msg.includes("could not find the function") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  )
}

// Texto que esta ruta escribe en las observaciones de la venta. Las ventas
// convertidas antes de que existiera cotizaciones.venta_id solo se pueden
// reconocer por esto.
const PREFIJO_OBSERVACION = "Convertida desde "

interface VentaDeCotizacion {
  id: string
  numero_venta: number
  estado: string
}

function prefijoClave(cotizacionId: string): string {
  return `cotizacion:${cotizacionId}`
}

function comoLista<T>(data: unknown): T[] {
  return Array.isArray(data) ? (data as T[]) : []
}

/**
 * Venta no anulada que ya salió de esta cotización, o null. Busca por
 * cotizaciones.venta_id (lo escriben el RPC desde la migración 327 y esta ruta
 * al convertir), por la clave de idempotencia, y por la observación para las
 * conversiones anteriores a este control.
 */
async function ventaVigenteDeCotizacion(
  organizationId: string,
  cotizacion: { id: string; venta_id?: string | null; numero_cotizacion?: string | null }
): Promise<VentaDeCotizacion | null> {
  const candidatas: VentaDeCotizacion[] = []

  if (cotizacion.venta_id) {
    const { data } = await supabaseAdmin
      .from("ventas")
      .select("id, numero_venta, estado")
      .eq("id", cotizacion.venta_id)
      .eq("organization_id", organizationId)
      .maybeSingle()
    if (data && !Array.isArray(data)) candidatas.push(data as VentaDeCotizacion)
  }

  const { data: porClave } = await supabaseAdmin
    .from("ventas")
    .select("id, numero_venta, estado")
    .eq("organization_id", organizationId)
    .ilike("idempotency_key", `${prefijoClave(cotizacion.id)}%`)
  candidatas.push(...comoLista<VentaDeCotizacion>(porClave))

  if (cotizacion.numero_cotizacion) {
    const prefijo = `${PREFIJO_OBSERVACION}${cotizacion.numero_cotizacion}`
    const { data: porObservacion } = await supabaseAdmin
      .from("ventas")
      .select("id, numero_venta, estado, observaciones")
      .eq("organization_id", organizationId)
      .ilike("observaciones", `${prefijo}%`)
    for (const v of comoLista<VentaDeCotizacion & { observaciones: string | null }>(porObservacion)) {
      // ilike es por prefijo: COT-001 no tiene que matchear COT-0010.
      const obs = v.observaciones || ""
      if (obs === prefijo || obs.startsWith(`${prefijo}.`)) candidatas.push(v)
    }
  }

  return candidatas.find((v) => v.estado !== "ANULADA") ?? null
}

/** Clave de idempotencia de la próxima conversión de esta cotización. */
async function claveConversion(organizationId: string, cotizacionId: string): Promise<string> {
  const { count } = await supabaseAdmin
    .from("ventas")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .ilike("idempotency_key", `${prefijoClave(cotizacionId)}%`)
  const previas = count ?? 0
  return previas === 0 ? prefijoClave(cotizacionId) : `${prefijoClave(cotizacionId)}:${previas}`
}

function esConversionDuplicada(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  const e = err as Record<string, unknown>
  const code = String(e.code ?? "")
  const texto = `${e.message ?? ""} ${e.details ?? ""}`.toLowerCase()
  if (code === "P0020" || texto.includes("cotizacion_ya_convertida")) return true
  return code === "23505" && texto.includes("idempotency")
}

/**
 * Deja asentado de qué venta salió la cotización. Desde la migración 327 ya lo
 * hace el RPC en la misma transacción; esto cubre la base sin esa migración.
 */
async function marcarCotizacionConvertida(organizationId: string, cotizacionId: string, ventaId: string) {
  if (!ventaId) return
  const { error } = await supabaseAdmin
    .from("cotizaciones")
    .update({ venta_id: ventaId })
    .eq("id", cotizacionId)
    .eq("organization_id", organizationId)
  if (error) {
    console.error("[convertir-venta] No se pudo registrar venta_id en la cotización:", error)
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // ADMIN siempre; TECNICO solo si la org habilitó `tecnicos_cobran_
    // cotizaciones` (migración 322, opt-in y default apagado). El guard es
    // fail-closed: con la columna sin migrar el técnico recibe el mismo 403
    // que recibía antes.
    const { error, session, organizationId, userId, role } =
      await requireCotizacionCobroAccess()
    if (error) return error

    const sucursalId = await sucursalParaEscritura({
      role,
      organizationId: organizationId!,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    if (!sucursalId) {
      return NextResponse.json(
        { error: "La organización no tiene sucursal principal configurada" },
        { status: 500 }
      )
    }

    const { id } = await params
    const body = await request.json()
    const data = convertSchema.parse(body)

    // Fetch cotizacion with items
    const { data: cotizacion, error: fetchError } = await supabaseAdmin
      .from("cotizaciones")
      .select(`
        *,
        clientes (*),
        ordenes_servicio!cotizaciones_orden_id_fkey (sucursal_id, tecnico_id, clientes (*)),
        items_cotizacion (*)
      `)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .single()

    // Out of the caller's branch scope = same answer as a missing quote, before
    // anything is checked, converted or written.
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    if (fetchError || !cotizacion || !cotizacionEnAlcance(alcance, cotizacion)) {
      return NextResponse.json(
        { error: "Cotización no encontrada" },
        { status: 404 }
      )
    }

    // TECNICO ownership check. El permiso de la 322 lo habilita a cerrar SU
    // trabajo, no el del resto del equipo: mismo alcance que ya tenían aprobar,
    // enviar, duplicar y el PUT. Sin esto, prender el toggle le abriría de
    // paso el cobro de las cotizaciones de todos los demás técnicos.
    if (role === "TECNICO" && cotizacion.created_by !== userId) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 })
    }

    if (cotizacion.estado !== "ACEPTADA") {
      return NextResponse.json(
        { error: "Solo se pueden convertir cotizaciones aceptadas" },
        { status: 400 }
      )
    }

    // Una cotizacion reemplazada por una revision sigue ACEPTADA (migracion
    // 311: es un hecho historico firmado, no se pisa el estado), pero ya no
    // es el documento vigente -- la revision lo es. Convertirla igual usaria
    // items de una version superada y, si la revision ya fue aprobada,
    // liberaria una segunda vez las reservas que la migracion 312 ya liberó
    // al aprobar esa revision.
    if (cotizacion.reemplazada_por) {
      return NextResponse.json(
        {
          error:
            "Esta cotización fue reemplazada por una revisión; convertí la revisión vigente en su lugar",
        },
        { status: 400 }
      )
    }

    // Un pedido del catálogo público se guarda como PRESUPUESTO, pero es una
    // compra de productos: se vende directo. El RPC ya consume su reserva del
    // catálogo (origen CATALOGO_PUBLICO, migración 337).
    if (cotizacion.tipo === "PRESUPUESTO" && cotizacion.origen !== "CATALOGO_PUBLICO") {
      return NextResponse.json(
        { error: "Los presupuestos planos deben convertirse primero a orden de servicio" },
        { status: 400 }
      )
    }

    // Una cotizacion ACEPTADA seguia ACEPTADA despues de convertirse, con el
    // boton visible: un segundo click, otra pestaña o un reintento creaba otra
    // venta que volvia a descontar stock, cargar la cuenta corriente y sumar
    // comision. Si la venta anterior sigue vigente se corta aca; si se anulo,
    // se permite volver a convertir (la anulacion repuso el stock).
    const ventaPrevia = await ventaVigenteDeCotizacion(organizationId!, cotizacion)
    if (ventaPrevia) {
      return NextResponse.json(
        {
          error: `Esta cotización ya se convirtió en la venta #${ventaPrevia.numero_venta}`,
          ventaId: ventaPrevia.id,
          numeroVenta: ventaPrevia.numero_venta,
        },
        { status: 409 }
      )
    }

    // Build item map for quick lookup
    const itemMap = new Map<string, any>()
    for (const item of cotizacion.items_cotizacion || []) {
      itemMap.set(item.id, item)
    }

    // Validate all requested items exist
    for (const reqItem of data.items) {
      if (!itemMap.has(reqItem.cotizacionItemId)) {
        return NextResponse.json(
          { error: `Ítem de cotización ${reqItem.cotizacionItemId} no encontrado` },
          { status: 400 }
        )
      }
    }

    // Get client info
    const cliente = cotizacion.clientes || (cotizacion.ordenes_servicio as any)?.clientes
    const clienteNombre = cliente?.nombre || "Sin nombre"
    const clienteTelefono = cliente?.telefono || null
    const clienteId = cliente?.id || null

    // Bug #3: sin cliente registrado, usar_cuenta_corriente no corre (el RPC lo
    // guardea por p_cliente_id) → la venta quedaría PAGADA sin debitar a nadie.
    // Mismo criterio que el alta de ventas (POST /api/ventas). Bloquear antes
    // de crear la venta.
    if (data.metodoPago === "CUENTA_CORRIENTE" && !clienteId) {
      return NextResponse.json(
        { error: "Debe seleccionar un cliente registrado para usar cuenta corriente" },
        { status: 400 }
      )
    }

    // La venta hereda la sucursal de la orden vinculada para mantener la
    // atribución por sucursal consistente (la cotización es org-wide). Si la
    // cotización no proviene de una orden, usa la sucursal activa resuelta arriba.
    const ventaSucursalId = (cotizacion.ordenes_servicio as any)?.sucursal_id ?? sucursalId

    // Exigir caja abierta (migración 450): la venta y su pago los arquea la caja
    // de la sucursal de la venta.
    const cajaCerrada = await bloqueoCajaCerrada(organizationId!, ventaSucursalId)
    if (cajaCerrada) return cajaCerrada

    // Phantom-stock guard: en ACEPTAR, reservar_items_cotizacion (migration 108)
    // reserva stock para TODO item con inventario_id. Tras la venta liberamos las
    // reservas con liberar_items_cotizacion, que libera TODAS las reservas de la
    // cotización (no solo las consumidas). Por eso la conversión debe ser
    // todo-o-nada: si data.items no incluye algún item reservado, ese stock
    // quedaría liberado sin haberse consumido (fantasma). Rechazamos la conversión
    // parcial de items reservados.
    const requestedIds = new Set(data.items.map((r) => r.cotizacionItemId))
    const reservedMissing = (cotizacion.items_cotizacion || []).filter(
      (it: any) => it.inventario_id && !requestedIds.has(it.id)
    )
    if (reservedMissing.length > 0) {
      return NextResponse.json(
        {
          error:
            "La conversión a venta debe incluir todos los ítems reservados de la cotización; convertir parcialmente dejaría stock reservado sin consumir.",
        },
        { status: 400 }
      )
    }

    // Map cotizacion items to venta items format.
    // inventarioId: priorizar override del request, sino el FK guardado en el item.
    // Si null: crear_venta_atomica no descuenta stock → la reserva queda fantasma.
    // descuento por item: transferir fielmente el descuento del item de cotización
    // (descuento_tipo 'porcentaje'/'fijo' → tipoDescuento 'PORCENTAJE'/'MONTO').
    // costo: snapshot histórico (migration 182) para no perder el margen de items
    // manuales (la RPC lo ignora hoy; lo consume la migration 199).
    const tasaCotizacion = Number(cotizacion.iva_porcentaje) || 0
    const pItems = data.items.map((reqItem) => {
      const cotItem = itemMap.get(reqItem.cotizacionItemId)!
      const descuentoValor = Number(cotItem.descuento_valor) || 0
      const esPorcentaje = cotItem.descuento_tipo === "porcentaje"
      return {
        inventarioId: reqItem.inventarioId ?? cotItem.inventario_id ?? null,
        descripcion: cotItem.descripcion,
        cantidad: cotItem.cantidad,
        precioUnitario: Number(cotItem.precio_unitario),
        diasGarantia: reqItem.diasGarantia,
        descuento: esPorcentaje ? 0 : descuentoValor,
        tipoDescuento: (esPorcentaje ? "PORCENTAJE" : "MONTO") as "MONTO" | "PORCENTAJE",
        porcentajeDescuento: esPorcentaje ? descuentoValor : 0,
        costo: cotItem.costo_unitario != null ? Number(cotItem.costo_unitario) : null,
        // La venta convertida conserva la tasa del presupuesto, no la del producto.
        // Solo si el presupuesto discrimina IVA (> 0): con 0 (precios finales, el
        // default) la línea queda sin tasa y cae al respaldo, como antes.
        ...(tasaCotizacion > 0 ? { ivaTasa: tasaCotizacion } : {}),
        // Multimoneda S7 (REQ-5.4): la línea en divisa pasa con la cotización y el importe del
        // presupuesto; no se consulta la del día. El costo ya está en moneda local.
        ...(cotItem.moneda_origen
          ? {
              monedaOrigen: cotItem.moneda_origen,
              precioOrigen: cotItem.precio_origen != null ? Number(cotItem.precio_origen) : null,
              tipoCambio: Number(cotItem.tipo_cambio ?? cotizacion.tipo_cambio),
              tipoCambioFuente: cotizacion.tipo_cambio_fuente ?? null,
              costoUnitario: cotItem.costo_unitario != null ? Number(cotItem.costo_unitario) : null,
            }
          : {}),
      }
    })

    // Calculate totals: el subtotal de la venta debe ser la suma de los NETOS por
    // línea (igual que calcItemNeto en cotizaciones/route.ts), no el bruto. Así
    // subtotal - descuentoGlobal + IVA reproduce el total aceptado de la cotización.
    const subtotal = pItems.reduce((sum, item) => {
      const bruto = item.cantidad * item.precioUnitario
      const neto =
        item.tipoDescuento === "MONTO"
          ? Math.max(0, bruto - item.descuento)
          : Math.max(0, bruto * (1 - item.porcentajeDescuento / 100))
      return sum + neto
    }, 0)

    // Map global discount type: cotizacion "fijo"/"porcentaje" → venta "MONTO"/"PORCENTAJE"
    const descGlobalTipo = cotizacion.descuento_global_tipo
    const descGlobalValor = Number(cotizacion.descuento_global_valor) || 0
    let tipoDescuento = "MONTO" as "MONTO" | "PORCENTAJE"
    let porcentajeDescuento = 0
    let descuentoMonto = 0

    if (descGlobalValor > 0) {
      if (descGlobalTipo === "porcentaje") {
        tipoDescuento = "PORCENTAJE"
        porcentajeDescuento = descGlobalValor
        descuentoMonto = subtotal * (descGlobalValor / 100)
      } else {
        tipoDescuento = "MONTO"
        descuentoMonto = Math.min(descGlobalValor, subtotal)
      }
    }

    const total = subtotal - descuentoMonto + Number(cotizacion.iva || 0)

    // Build observaciones with cotizacion reference
    const obsPrefix = `Convertida desde ${cotizacion.numero_cotizacion}`
    const observaciones = data.observaciones
      ? `${obsPrefix}. ${data.observaciones}`
      : obsPrefix

    // Shared RPC params (mirrors crear_venta_atomica signature exactly)
    const rpcParams: Record<string, any> = {
      p_org_id: organizationId!,
      p_vendedor_id: userId!,
      p_cliente_id: clienteId,
      p_cliente_nombre: clienteNombre,
      p_cliente_telefono: clienteTelefono,
      p_subtotal: subtotal,
      p_descuento: descuentoMonto,
      p_tipo_descuento: tipoDescuento,
      p_porcentaje_descuento: porcentajeDescuento,
      p_total: total,
      p_metodo_pago: data.metodoPago,
      p_observaciones: observaciones,
      p_numero_referencia: null,
      p_cuotas: null,
      p_recargo_porcentaje: null,
      p_monto_original: null,
      p_items: pItems,
      p_sucursal_id: ventaSucursalId,
      // Bug #3: registrar el pago explícito del total. Sin p_pagos el RPC marca
      // la venta PAGADA pero NO ejecuta usar_cuenta_corriente, así que una venta
      // en CUENTA_CORRIENTE nunca debitaba la cuenta del cliente. Con p_pagos, el
      // loop del RPC corre usar_cuenta_corriente para el pago en cuenta corriente.
      p_pagos: total > 0 ? [{ metodo: data.metodoPago, monto: total }] : null,
      // Clave por cotizacion: el indice unico (organization_id, idempotency_key)
      // de la migracion 200 rechaza una segunda venta para la misma cotizacion
      // aunque dos requests lleguen a la vez. El sufijo cuenta las conversiones
      // previas (ya anuladas) para permitir convertir de nuevo despues de anular.
      p_idempotency_key: await claveConversion(organizationId!, id),
    }

    // --- Atomic RPC path (migration 246) ---
    const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc(
      "convertir_cotizacion_venta_atomica",
      { ...rpcParams, p_cotizacion_id: id }
    )

    if (!rpcError) {
      const ventaId = rpcResult?.ventaId || rpcResult
      await marcarCotizacionConvertida(organizationId!, id, ventaId)

      const { data: venta } = await supabaseAdmin
        .from("ventas")
        .select("numero_venta")
        .eq("id", ventaId)
        .single()

      return NextResponse.json(
        { ventaId, numeroVenta: venta?.numero_venta },
        { status: 201 }
      )
    }

    if (esConversionDuplicada(rpcError)) {
      const ventaExistente = await ventaVigenteDeCotizacion(organizationId!, cotizacion)
      return NextResponse.json(
        {
          error: ventaExistente
            ? `Esta cotización ya se convirtió en la venta #${ventaExistente.numero_venta}`
            : "Esta cotización ya se está convirtiendo en venta. Actualizá la página.",
          ...(ventaExistente && { ventaId: ventaExistente.id, numeroVenta: ventaExistente.numero_venta }),
        },
        { status: 409 }
      )
    }

    // Not a function-missing error → propagate
    if (!isFunctionMissingError(rpcError)) {
      console.error("Error en convertir_cotizacion_venta_atomica:", rpcError)
      return NextResponse.json(
        { error: rpcError.message || "Error al crear venta" },
        { status: 400 }
      )
    }

    // --- Two-step JS fallback (pre-migration 246) ---
    // Best-effort: sale + non-fatal liberar (cannot be atomic pre-migration)
    console.warn(
      "[convertir-venta] convertir_cotizacion_venta_atomica not found; falling back to two-step path"
    )

    const { data: fallbackResult, error: fallbackError } = await supabaseAdmin.rpc(
      "crear_venta_atomica",
      rpcParams
    )

    if (fallbackError) {
      if (esConversionDuplicada(fallbackError)) {
        return NextResponse.json(
          { error: "Esta cotización ya se convirtió en venta. Actualizá la página." },
          { status: 409 }
        )
      }
      console.error("Error en crear_venta_atomica:", fallbackError)
      return NextResponse.json(
        { error: fallbackError.message || "Error al crear venta" },
        { status: 400 }
      )
    }

    const ventaId = fallbackResult?.ventaId || fallbackResult
    await marcarCotizacionConvertida(organizationId!, id, ventaId)

    // Release reservations (best-effort in fallback — cannot be atomic here).
    //
    // No se agrega acá el consumo de la reserva del catálogo (clases B y C de
    // la migración 315): este camino sólo corre cuando falta
    // convertir_cotizacion_venta_atomica, y la 315 REDEFINE esa función. Una
    // base que cae en el fallback tampoco tiene la 315, ni
    // consumir_reserva_catalogo, ni la tabla de reservas — la llamada sería
    // siempre un no-op. Los dos hechos van juntos: si alguna vez se aplica la
    // 315, este fallback deja de alcanzarse.
    //
    // El error se mira explícitamente: supabaseAdmin.rpc() resuelve con
    // { error } en vez de tirar, así que un try/catch acá nunca dispara y el
    // fallo se perdería sin siquiera loguearse.
    const { error: releaseErr } = await supabaseAdmin.rpc("liberar_items_cotizacion", {
      p_cotizacion_id: id,
      p_user_id: userId,
      p_motivo: "Reserva consumida por conversión a venta",
    })
    if (releaseErr) {
      console.error("Error releasing cotizacion reservations after sale:", releaseErr)
    }

    const { data: venta } = await supabaseAdmin
      .from("ventas")
      .select("numero_venta")
      .eq("id", ventaId)
      .single()

    return NextResponse.json(
      { ventaId, numeroVenta: venta?.numero_venta },
      { status: 201 }
    )

  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error converting cotizacion to venta:", error)
    return NextResponse.json(
      { error: "Error al convertir cotización a venta" },
      { status: 500 }
    )
  }
}

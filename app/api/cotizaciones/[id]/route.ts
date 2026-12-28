import { idsConLineasNuevas, rechazarItemsEnDivisa } from "@/lib/currency/bloqueo-divisa.server"
import { camposDivisa, columnasDivisa, type FilaGuardada } from "@/lib/currency/presupuesto-divisa"
import { resolverDivisaPresupuesto } from "@/lib/currency/presupuesto-divisa.server"
import { NextResponse } from "next/server"
import { requireAuth, canViewCotizacionCosts } from "@/lib/auth-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { createAuditLogger } from "@/lib/audit"
import { transicionarOrden } from "@/lib/orden-transicion"
import { hasPlanFeature } from "@/lib/subscriptions"
import { dateNumberInTimeZone, dateOnlyToNoonUtcISO, DEFAULT_TIMEZONE } from "@/lib/timezone"
import { AVISO_MONTO_ORDEN, montoCalculadoDeOrden, cotizacionesVigentesDeOrden } from "@/lib/cotizacion-presupuesto"
import { marcarOriginalReemplazada, restaurarOriginalDeRevision } from "@/lib/cotizacion-revision"
import { validarInforme, esInforme, veredictoSchema, causaDanoSchema } from "@/lib/cotizacion-informe"
import { rejectIfPractica } from "@/lib/onboarding/practica"
import { z } from "zod"
import { CLASES_RENGLON } from "@/lib/reportes/clasificacion-ingresos"
import { motivoNoEditableAceptada } from "@/lib/cotizacion-puede-revisar"
import { cotizacionEnAlcance, ordenEnAlcance, resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { adjuntosDeLinea } from "@/lib/cotizaciones/adjuntos-linea"

// The typed client infers an embedded to-one relation as an array; the row carries one order.
type ConAlcance = Parameters<typeof cotizacionEnAlcance>[1]

// Detecta el error de "la función no existe todavía", que acá significa
// "la migración 315 no se corrió a mano aún". Mismo helper que las rutas de
// aprobar y convertir-venta; se repite en vez de compartirse para no tocar esos
// archivos en este cambio.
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

const itemSchema = z.object({
  id: z.string().optional(),
  descripcion: z.string().min(1, "Descripción requerida"),
  cantidad: z.number().int().positive("Cantidad debe ser mayor a 0"),
  precioUnitario: z.number().positive("Precio debe ser mayor a 0"),
  costoUnitario: z.number().min(0).nullable().optional(),
  unidad: z.string().optional(),
  descuentoTipo: z.enum(["porcentaje", "fijo"]).optional(),
  descuentoValor: z.number().min(0).optional(),
  inventarioId: z.string().nullable().optional(),
  servicioId: z.string().nullable().optional(),
  tipoRepuesto: z.enum(["ORIGINAL", "ALTERNATIVO", "RECICLADO", "NO_APLICA"]).optional(),
  // Servicio o repuesto, según lo marcó quien arma el presupuesto (migración 457).
  clase: z.enum(CLASES_RENGLON).nullable().optional(),
  // Multimoneda S7: línea en divisa. precioUnitario (local) lo recalcula el servidor.
  moneda: z.enum(["USD", "EUR"]).nullable().optional(),
  precioOrigen: z.number().positive("Precio debe ser mayor a 0").nullable().optional(),
})

const condicionesSchema = z.object({
  diagnostico: z.string().nullable().optional(),
  plazoEstimadoDias: z.number().int().min(0).nullable().optional(),
  anticipoTipo: z.enum(["porcentaje", "fijo"]).optional(),
  anticipoValor: z.number().min(0).optional(),
  garantiaDias: z.number().int().min(0).optional(),
  garantiaAlcance: z.enum(["REPUESTO", "MANO_OBRA", "AMBOS", "NINGUNA"]).optional(),
  politicaAbandonoDias: z.number().int().min(0).nullable().optional(),
}).optional().nullable()

const equipoSchema = z.object({
  dispositivo: z.string().min(1),
  tipoDispositivoId: z.string().optional().nullable(),
  tipoDispositivo: z.string().optional().nullable(),
  marca: z.string().optional().nullable(),
  modelo: z.string().optional().nullable(),
  color: z.string().optional().nullable(),
  imei: z.string().optional().nullable(),
  numeroSerie: z.string().optional().nullable(),
  // El equipo no ingresó al taller: el PDF y el link lo aclaran (presupuesto sin revisar).
  sinRevisar: z.boolean().optional(),
  problemaReportado: z.string().min(1),
  condiciones: condicionesSchema,
})

const checklistSchema = z.object({
  templateId: z.string(),
  tipoDispositivoId: z.string().optional().nullable(),
  valores: z.record(z.string(), z.union([z.boolean(), z.string(), z.null()])),
  notas: z.string().optional().nullable(),
})

// Cambios de estado que el PUT genérico acepta. ACEPTADA no es destino de
// ninguno: se llega solo por /aprobar (firma) o el portal público, que además
// reservan el stock. Una ACEPTADA solo se puede rechazar (libera su reserva).
// Reenviar el estado actual es un no-op y no pasa por esta tabla.
const TRANSICIONES_ESTADO_PUT: Record<string, string[]> = {
  BORRADOR: ["ENVIADA", "RECHAZADA"],
  ENVIADA: ["BORRADOR", "RECHAZADA"],
  ACEPTADA: ["RECHAZADA"],
  RECHAZADA: ["BORRADOR", "ENVIADA"],
}

const updateCotizacionSchema = z.object({
  estado: z.enum(["BORRADOR", "ENVIADA", "ACEPTADA", "RECHAZADA"]).optional(),
  notas: z.string().optional(),
  fechaVencimiento: z.string().nullable().optional(),
  items: z.array(itemSchema).optional(),
  terminos: z.string().nullable().optional(),
  descuentoGlobalTipo: z.enum(["porcentaje", "fijo"]).optional(),
  descuentoGlobalValor: z.number().min(0).optional(),
  ivaPorcentaje: z.number().min(0).max(100).optional(),
  tipoCambio: z.number().positive().nullable().optional(),
  sectorId: z.string().nullable().optional(),
  ordenId: z.string().nullable().optional(),
  equipo: equipoSchema.optional(),
  checklist: checklistSchema.nullable().optional(),
  veredicto: veredictoSchema.nullable().optional(),
  diagnosticoTecnico: z.string().max(4000).nullable().optional(),
  causaDano: causaDanoSchema.nullable().optional(),
  presentadoAnte: z.string().max(200).nullable().optional(),
  // Solo para editar los items de una ACEPTADA: el usuario elige si la firma
  // del cliente sigue valiendo (MANTENER) o si vuelve a pedirla (PEDIR_FIRMA).
  modoAceptada: z.enum(["MANTENER", "PEDIR_FIRMA"]).optional(),
})

// Revierte una orden a EN_DIAGNOSTICO cuando deja de tener un presupuesto
// activo (última cotización desvinculada o eliminada) y registra el evento
// correspondiente en el historial. Usado por recalcPresupuestoOrden (PUT) y
// por el DELETE de cotización.
async function revertirOrdenSinPresupuestoActivo(
  ordenId: string,
  organizationId: string,
  estadoAnterior: string,
  descripcion: string,
  userId?: string | null
) {
  // UPDATE atómico vía la máquina de estados: solo revierte desde PRESUPUESTADO
  // (transición válida). Si la orden ya no está en ese estado —o es APROBADO—
  // el helper devuelve no-ok y no tocamos nada: evita el regreso inválido #6a.
  const resultado = await transicionarOrden(supabaseAdmin, {
    ordenId,
    organizationId,
    esperado: "PRESUPUESTADO",
    nuevo: "EN_DIAGNOSTICO",
    camposExtra: {
      presupuesto: null,
      costo_final: null,
      presupuesto_aprobado_portal: false,
      presupuesto_firma_url: null,
      presupuesto_fecha_aprobacion: null,
    },
  })

  if (!resultado.ok) return

  // Evento en el historial de la orden (fire-and-forget: un fallo acá no
  // debe hacer fallar la actualización/eliminación de la cotización)
  void (async () => {
    try {
      await supabaseAdmin.from("orden_eventos").insert({
        orden_id: ordenId,
        organization_id: organizationId,
        tipo: "CAMBIO_ESTADO",
        estado_anterior: estadoAnterior,
        estado_nuevo: "EN_DIAGNOSTICO",
        descripcion,
        ...(userId ? { created_by: userId } : {}),
      })
    } catch (err) {
      console.error("Error inserting orden_evento:", err)
    }
  })()
}

/** Escribe el monto en la orden. false = no se pudo guardar y la orden sigue con el anterior. */
async function escribirMontoOrden(ordenId: string, monto: number | null): Promise<boolean> {
  const { error } = await supabaseAdmin
    .from("ordenes_servicio")
    .update({ presupuesto: monto, costo_final: monto })
    .eq("id", ordenId)
  if (error) console.error(`Error actualizando el monto de la orden ${ordenId}:`, error)
  return !error
}

/** false = el monto de la orden quedó desactualizado. */
async function recalcPresupuestoOrden(ordenId: string, organizationId: string, userId?: string | null): Promise<boolean> {
  const { monto: total, cotizaciones: cantidad } = await montoCalculadoDeOrden(ordenId)

  // Sin cotizaciones pero con servicios o repuestos, el monto son esas líneas
  // (migración 421): no se borra un monto que todavía tiene de dónde salir.
  if (cantidad > 0 || total > 0) {
    return escribirMontoOrden(ordenId, total)
  } else {
    const { data: orden } = await supabaseAdmin
      .from("ordenes_servicio")
      .select("estado")
      .eq("id", ordenId)
      .single()
    if (orden && orden.estado === "PRESUPUESTADO") {
      await revertirOrdenSinPresupuestoActivo(
        ordenId,
        organizationId,
        orden.estado,
        "Cotización desvinculada o eliminada: se removió el último presupuesto activo de la orden",
        userId
      )
    } else {
      return escribirMontoOrden(ordenId, null)
    }
  }
  return true
}

function calcItemNeto(item: { cantidad: number; precioUnitario: number; descuentoTipo?: string; descuentoValor?: number }) {
  const bruto = item.cantidad * item.precioUnitario
  const dv = item.descuentoValor || 0
  if (dv <= 0) return bruto
  if (item.descuentoTipo === "fijo") return Math.max(0, bruto - dv)
  return Math.max(0, bruto * (1 - dv / 100))
}

function formatCotizacion(c: any, includeCosts: boolean) {
  const orden = c.ordenes_servicio
  const cliente = c.clientes || orden?.clientes
  const sector = c.sectores_cliente
  return {
    id: c.id,
    ordenId: c.orden_id,
    clienteId: c.cliente_id,
    sectorId: c.sector_id,
    numeroCotizacion: c.numero_cotizacion,
    estado: c.estado,
    fechaVencimiento: c.fecha_vencimiento,
    notas: c.notas,
    subtotal: c.subtotal,
    iva: c.iva,
    total: c.total,
    createdAt: c.created_at,
    publicToken: c.public_token,
    firmaAprobacion: c.firma_aprobacion,
    firmaMime: c.firma_mime,
    fechaAprobacion: c.fecha_aprobacion,
    descuentoGlobalTipo: c.descuento_global_tipo,
    descuentoGlobalValor: c.descuento_global_valor,
    ivaPorcentaje: c.iva_porcentaje,
    terminos: c.terminos,
    tipo: c.tipo || "ORDEN",
    equipo: c.equipo_snapshot || null,
    checklist: c.checklist_snapshot || null,
    veredicto: c.veredicto ?? null,
    diagnosticoTecnico: c.diagnostico_tecnico ?? null,
    causaDano: c.causa_dano ?? null,
    presentadoAnte: c.presentado_ante ?? null,
    convertidaAOrdenId: c.convertida_a_orden_id || null,
    // Venta que salió de esta cotización (migración 327): con valor, la UI no
    // ofrece volver a convertirla.
    ventaId: c.venta_id || null,
    reemplazadaPor: c.reemplazada_por,
    revisionDe: c.revision_de,
    orden: orden ? {
      id: orden.id,
      numeroOrden: orden.numero_orden,
      dispositivo: orden.dispositivo,
      cliente: orden.clientes,
    } : null,
    cliente: cliente ? {
      id: cliente.id,
      nombre: cliente.nombre,
      email: cliente.email,
      telefono: cliente.telefono,
    } : null,
    sector: sector ? {
      id: sector.id,
      nombre: sector.nombre,
    } : null,
    items: c.items_cotizacion?.map((i: any) => ({
      id: i.id,
      descripcion: i.descripcion,
      cantidad: i.cantidad,
      precioUnitario: i.precio_unitario,
      // Cost/margin data is ADMIN-only (server-side enforced, not just hidden in UI).
      costoUnitario: includeCosts && i.costo_unitario != null ? Number(i.costo_unitario) : null,
      subtotal: i.subtotal,
      unidad: i.unidad,
      descuentoTipo: i.descuento_tipo,
      descuentoValor: i.descuento_valor,
      inventarioId: i.inventario_id ?? null,
      servicioId: i.servicio_id ?? null,
      tipoRepuesto: i.tipo_repuesto || "NO_APLICA",
      clase: i.clase ?? null,
      // Lo que el cliente escribió y adjuntó a la línea desde el catálogo.
      comentarioCliente: i.comentario_cliente ?? null,
      adjuntos: adjuntosDeLinea(i.adjuntos),
      ...camposDivisa(i),
    })),
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const { id } = await params

    // Try by organization_id first (supports both standalone and order-linked)
    const { data: cotizacion, error: dbError } = await supabaseAdmin
      .from("cotizaciones")
      .select(`
        *,
        ordenes_servicio!cotizaciones_orden_id_fkey (
          id, numero_orden, dispositivo, organization_id, sucursal_id, tecnico_id,
          clientes (*)
        ),
        clientes (*),
        sectores_cliente (id, nombre),
        items_cotizacion (*)
      `)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .single()

    // A quote linked to an order of another branch is "not found" for this caller.
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    if (dbError || !cotizacion || !cotizacionEnAlcance(alcance, cotizacion)) {
      return NextResponse.json(
        { error: "Cotización no encontrada" },
        { status: 404 }
      )
    }

    return NextResponse.json(
      conTelefonoSegunPermiso(formatCotizacion(cotizacion, canViewCotizacionCosts(role)), await puedeVerTelefonoClientes(role, organizationId!))
    )
  } catch (error) {
    console.error("Error fetching cotizacion:", error)
    return NextResponse.json(
      { error: "Error al obtener cotización" },
      { status: 500 }
    )
  }
}

// Vencimiento para una cotización que vuelve a pedir firma: hoy + la validez
// configurada por la organización (misma regla que enviar/ y duplicar/).
async function vencimientoPorDefecto(organizationId: string): Promise<string> {
  const { data: orgConfig } = await supabaseAdmin
    .from("organizations")
    .select("cotizacion_validez_dias")
    .eq("id", organizationId)
    .single()
  const vencimiento = new Date()
  vencimiento.setDate(vencimiento.getDate() + (orgConfig?.cotizacion_validez_dias || 30))
  return vencimiento.toISOString()
}

async function quitarItems(cotizacionId: string, ids: string[]) {
  if (ids.length === 0) return { error: null }
  return supabaseAdmin.from("items_cotizacion").delete().eq("cotizacion_id", cotizacionId).in("id", ids)
}

// Vuelve a dejar los items como estaban (mismos ids: items_factura los
// referencia) y saca los que habían entrado en su lugar. Repone antes de sacar:
// si algo falla, sobran items, nunca faltan. Best effort: queda en el log para
// arreglarlo a mano.
async function restaurarItems(cotizacionId: string, anteriores: Record<string, unknown>[], idsNuevos: string[]) {
  const { error: insErr } = anteriores.length
    ? await supabaseAdmin.from("items_cotizacion").insert(anteriores)
    : { error: null }
  const { error: delErr } = insErr ? { error: null } : await quitarItems(cotizacionId, idsNuevos)
  if (delErr || insErr) {
    console.error(`[cotizaciones] MANUAL ATTENTION: no se pudieron restaurar los items de ${cotizacionId}`, delErr ?? insErr)
  }
}

export async function PUT(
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
    const body = await request.json()
    const data = updateCotizacionSchema.parse(body)

    // Verify cotizacion exists and belongs to org
    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("cotizaciones")
      .select("id, estado, tipo, origen, organization_id, created_by, iva_porcentaje, descuento_global_tipo, descuento_global_valor, orden_id, revision_de, veredicto, diagnostico_tecnico, causa_dano, presentado_ante, venta_id, convertida_a_orden_id, reemplazada_por, fecha_vencimiento, tipo_cambio, tipo_cambio_fuente, items_cotizacion(id), ordenes_servicio!cotizaciones_orden_id_fkey(id, sucursal_id, tecnico_id)")
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .single()

    // A quote linked to an order outside the caller's branch scope answers like a
    // missing one, before anything is validated or written.
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    if (fetchError || !existing || !cotizacionEnAlcance(alcance, existing as ConAlcance)) {
      return NextResponse.json(
        { error: "Cotización no encontrada" },
        { status: 404 }
      )
    }

    // TECNICO sólo puede editar cotizaciones creadas por él mismo
    if (role === "TECNICO" && existing.created_by !== userId) {
      return NextResponse.json(
        { error: "No autorizado para editar esta cotización" },
        { status: 403 }
      )
    }

    // Rechazar una solicitud del catálogo devuelve su stock (trigger de la
    // migración 315). Reabrirla dejaría una solicitud viva que no retiene nada:
    // el storefront ofrece las unidades y esta cotización cree tenerlas. Para
    // el catálogo lo correcto es una solicitud nueva, no resucitar la muerta.
    if (
      existing.origen === "CATALOGO_PUBLICO" &&
      existing.estado === "RECHAZADA" &&
      data.estado !== undefined &&
      data.estado !== "RECHAZADA"
    ) {
      return NextResponse.json(
        {
          error:
            "Una solicitud del catálogo rechazada no se puede reabrir: su stock ya se devolvió. Creá una solicitud nueva.",
        },
        { status: 400 }
      )
    }

    // Transición de estado. ACEPTADA no se asigna por acá: aceptar exige la
    // firma que pide /aprobar (o el portal público) y es lo que reserva el
    // stock; marcarla aceptada a mano saltea las dos cosas.
    const cambiaEstado = data.estado !== undefined && data.estado !== existing.estado
    if (cambiaEstado && data.estado === "ACEPTADA") {
      return NextResponse.json(
        {
          error:
            "Una cotización se acepta con la aprobación del cliente (Aprobar, con su firma) o desde el link público, no cambiando su estado.",
        },
        { status: 400 }
      )
    }
    if (cambiaEstado && !(TRANSICIONES_ESTADO_PUT[existing.estado] ?? []).includes(data.estado!)) {
      return NextResponse.json(
        { error: `No se puede pasar una cotización de ${existing.estado} a ${data.estado}.` },
        { status: 400 }
      )
    }

    // Una RECHAZADA no se edita: se reabre (BORRADOR/ENVIADA) o se duplica.
    if (existing.estado === "RECHAZADA" && data.items) {
      return NextResponse.json(
        { error: "No se puede modificar una cotización rechazada" },
        { status: 400 }
      )
    }

    // Editar los items de una ACEPTADA. Tiene firma del cliente y stock
    // reservado contra esos items, así que el usuario elige explícitamente:
    //  - MANTENER: sigue ACEPTADA con la firma; la reserva se concilia con los
    //    items nuevos (reservar_items_cotizacion reserva lo que falta y devuelve
    //    lo que sobra). Sin stock, se restauran los items anteriores.
    //  - PEDIR_FIRMA: se borra la firma, se libera la reserva y vuelve a
    //    ENVIADA para que el cliente firme de nuevo.
    const editaAceptada = existing.estado === "ACEPTADA" && data.items !== undefined
    const modoAceptada = editaAceptada ? data.modoAceptada : undefined
    if (editaAceptada) {
      const rechazo = motivoNoEditableAceptada(existing)
      if (rechazo) {
        return NextResponse.json({ error: rechazo }, { status: 400 })
      }
      if (!modoAceptada) {
        return NextResponse.json(
          { error: "Elegí si la cotización sigue aceptada o si el cliente tiene que firmarla de nuevo" },
          { status: 400 }
        )
      }
      if (cambiaEstado) {
        return NextResponse.json(
          { error: "No se puede cambiar el estado y editar los items de una cotización aceptada a la vez" },
          { status: 400 }
        )
      }
    }

    // El vencimiento de una ACEPTADA ya no importa mientras siga aceptada; si
    // vuelve a pedir firma, necesita uno vigente (se asigna más abajo si el que
    // trae el formulario ya pasó).
    if (modoAceptada === "MANTENER") {
      data.fechaVencimiento = undefined
    }
    let vencimientoVencido = false

    // Validate fecha_vencimiento is not in the past. Por día calendario de la
    // organización, igual que en el alta: en UTC "hoy" ya venció a las 21:00.
    if (data.fechaVencimiento) {
      const { data: orgTz } = await supabaseAdmin
        .from("organizations")
        .select("zona_horaria")
        .eq("id", organizationId!)
        .single()
      const tz = orgTz?.zona_horaria || DEFAULT_TIMEZONE
      const vencido =
        dateNumberInTimeZone(dateOnlyToNoonUtcISO(data.fechaVencimiento), tz) < dateNumberInTimeZone(new Date(), tz)
      if (vencido && modoAceptada === "PEDIR_FIRMA") {
        vencimientoVencido = true
      } else if (vencido) {
        return NextResponse.json(
          { error: "La fecha de vencimiento no puede ser anterior a hoy" },
          { status: 400 }
        )
      }
    }

    const updateData: Record<string, any> = {}

    if (data.estado !== undefined) updateData.estado = data.estado
    if (data.notas !== undefined) updateData.notas = data.notas
    if (data.terminos !== undefined) updateData.terminos = data.terminos
    if (data.fechaVencimiento !== undefined) {
      updateData.fecha_vencimiento = data.fechaVencimiento
        ? dateOnlyToNoonUtcISO(data.fechaVencimiento)
        : null
    }
    if (data.descuentoGlobalTipo !== undefined) updateData.descuento_global_tipo = data.descuentoGlobalTipo
    if (data.descuentoGlobalValor !== undefined) updateData.descuento_global_valor = data.descuentoGlobalValor
    if (data.ivaPorcentaje !== undefined) updateData.iva_porcentaje = data.ivaPorcentaje
    // Multimoneda S7: con fuente, la cotización es la de las líneas en divisa y no se pisa con el
    // campo libre (se cambia por /cotizacion-cambio, que recalcula las líneas).
    if (data.tipoCambio !== undefined && !existing.tipo_cambio_fuente) updateData.tipo_cambio = data.tipoCambio
    if (data.sectorId !== undefined) updateData.sector_id = data.sectorId

    if (data.veredicto !== undefined) updateData.veredicto = data.veredicto
    if (data.diagnosticoTecnico !== undefined) {
      updateData.diagnostico_tecnico = data.diagnosticoTecnico?.trim() || null
    }
    if (data.causaDano !== undefined) updateData.causa_dano = data.causaDano
    if (data.presentadoAnte !== undefined) {
      updateData.presentado_ante = data.presentadoAnte?.trim() || null
    }

    // La regla solo corre si el pedido toca el estado que le importa. Un PUT que
    // solo cambia notas o fecha no empeora nada: frenarlo dejaria inservible a
    // toda cotizacion vieja de cero items y veredicto NULL, que ni siquiera se
    // podria rechazar. El PUT viejo aceptaba `items: []` sin minimo, asi que esas
    // filas pueden existir.
    const tocaElInforme =
      data.items !== undefined ||
      data.veredicto !== undefined ||
      data.diagnosticoTecnico !== undefined ||
      data.causaDano !== undefined

    if (tocaElInforme) {
      // La regla mira el estado RESULTANTE, no el payload: un pedido puede
      // cambiar el veredicto sin mandar items, y viceversa. Por eso se fusiona
      // contra la fila existente en vez de vivir en un refine de Zod.
      const itemsResultantes = data.items !== undefined
        ? data.items
        : (existing.items_cotizacion || [])
      const mensajeInforme = validarInforme({
        cantidadItems: itemsResultantes.length,
        veredicto: data.veredicto !== undefined ? data.veredicto : existing.veredicto,
        diagnosticoTecnico: data.diagnosticoTecnico !== undefined
          ? data.diagnosticoTecnico
          : existing.diagnostico_tecnico,
        causaDano: data.causaDano !== undefined ? data.causaDano : existing.causa_dano,
      })
      if (mensajeInforme) {
        return NextResponse.json({ error: mensajeInforme }, { status: 400 })
      }
    }

    // Reasignación de orden (vincular/desvincular). Solo tipo ORDEN.
    let ordenIdChanged = false
    const oldOrdenId: string | null = existing.orden_id || null
    const newOrdenId: string | null | undefined = data.ordenId === undefined
      ? undefined
      : (data.ordenId || null)
    if (newOrdenId !== undefined && newOrdenId !== oldOrdenId) {
      if (existing.tipo === "PRESUPUESTO") {
        return NextResponse.json(
          { error: "No se puede vincular un presupuesto a una orden. Convertilo a orden primero." },
          { status: 400 }
        )
      }
      if (["ACEPTADA", "RECHAZADA"].includes(existing.estado)) {
        return NextResponse.json(
          { error: "No se puede reasignar una cotización aceptada o rechazada" },
          { status: 400 }
        )
      }
      if (newOrdenId) {
        const { data: ordenTarget, error: ordenErr } = await supabaseAdmin
          .from("ordenes_servicio")
          .select("id, organization_id, sucursal_id, tecnico_id")
          .eq("id", newOrdenId)
          .eq("organization_id", organizationId!)
          .single()
        // The target order must be inside the caller's scope too.
        if (ordenErr || !ordenTarget || !ordenEnAlcance(alcance, ordenTarget)) {
          return NextResponse.json(
            { error: "Orden destino no encontrada" },
            { status: 404 }
          )
        }
        const practica = await rejectIfPractica(newOrdenId, organizationId!)
        if (practica) return practica
      }
      updateData.orden_id = newOrdenId
      ordenIdChanged = true
    }

    // Equipo/checklist sólo aplican a PRESUPUESTO.
    if (existing.tipo === "PRESUPUESTO") {
      if (data.equipo !== undefined) updateData.equipo_snapshot = data.equipo
      if (data.checklist !== undefined) updateData.checklist_snapshot = data.checklist
    } else if (data.equipo || data.checklist) {
      return NextResponse.json(
        { error: "No se pueden modificar equipo/checklist en cotizaciones tipo ORDEN" },
        { status: 400 }
      )
    }

    // Deshace el cambio de items si después no se puede guardar la cotización.
    let deshacerItems: (() => Promise<void>) | null = null

    // If updating items, recalculate totals with discounts/IVA
    if (data.items) {
      const ivaPct = data.ivaPorcentaje ?? existing.iva_porcentaje ?? 0
      // Igual que el IVA: si el pedido no trae el descuento global, vale el
      // guardado. Antes caía a 0 y un PUT con solo las líneas borraba el
      // descuento del total (p. ej. el cupón del catálogo, migración 434)
      // aunque la cotización lo siguiera mostrando.
      const descGlobalTipo = data.descuentoGlobalTipo ?? existing.descuento_global_tipo ?? "porcentaje"
      const descGlobalValor = data.descuentoGlobalValor ?? (Number(existing.descuento_global_valor) || 0)

      // Cost/margin data is ADMIN-only, uniformly (VENDEDOR included — they
      // have no cotizaciones nav access today, so losing cost entry here is
      // deliberate, not an oversight; see canViewCotizacionCosts). Non-admin
      // actors never see costoUnitario in GET responses, so their edit
      // payload can't carry trustworthy values — resolve costs server-side
      // instead:
      //  - existing item (matched to a stored row) with an UNCHANGED inventario
      //    link: preserve the DB's current costo_unitario, ignoring whatever
      //    the client sent (blocks spoofing and prevents an edit from silently
      //    wiping out cost data an admin entered earlier).
      //  - existing item whose inventario link CHANGED (relinked to another
      //    product, or unlinked): the old cost no longer applies — re-derive
      //    from the new inventario.precio_compra, or null if unlinked.
      //  - new item linked to inventario: derive from inventario.precio_compra.
      //  - new free-text item: costo_unitario stays null.
      //
      // Matching an existing item cannot rely on item.id alone. This handler
      // deletes every items_cotizacion row and re-inserts fresh ones on each
      // PUT, and the insert never supplies an id (the column defaults to
      // generate_cuid()), so ids change on every save. Any client holding a
      // pre-save copy — a second tab, or the SWR cache in cotizacion-list,
      // which sets revalidateOnFocus: false — submits ids that no longer
      // exist. The id lookup missed, the item looked new, and a free-text line
      // (nothing to re-derive from) lost the manual cost an ADMIN had entered.
      //
      // The fix is a natural key — descripción (trimmed, case-insensitive)
      // plus the inventario link — used ONLY when the client sent an id that
      // missed. The key is the tuple that decides which cost applies, so a hit
      // means the same line: it also implies the link is unchanged, since the
      // link is part of the key. Restricting it to payloads that carry an id
      // keeps a genuinely new line (no id) from inheriting a same-named row's
      // cost. Rows are recreated rather than diffed because turning this into
      // a three-way diff would rework a write path that also feeds
      // recalcPresupuestoOrden, the stock reservations released by
      // liberar_items_cotizacion, and the items_factura.cotizacion_item_id FK
      // — and items_cotizacion has no unique constraint to upsert on anyway.
      //
      // Two limits, on purpose: a line renamed by the same edit that carries a
      // stale id is indistinguishable from a new line and still resolves to
      // null, and an ambiguous key (several stored rows sharing it but
      // disagreeing on cost) declines to guess.
      const canViewCosts = canViewCotizacionCosts(role)
      type StoredItemCost = { costoUnitario: number | null; inventarioId: string | null }
      // El separador se escribe como ESCAPE, nunca como el carácter literal.
      // Un NUL crudo en el fuente hace que ripgrep clasifique el archivo como
      // binario: informa "binary file matches" y devuelve CERO líneas, así que
      // la ruta entera desaparece de toda búsqueda del proyecto. Y `git diff`
      // pinta el NUL como un espacio común, así que quien revisa el PR lee un
      // separador de espacio — que sería inseguro, porque las descripciones
      // tienen espacios; cualquier editor o formateador que limpie caracteres
      // de control convertiría la clave segura en esa otra, en silencio.
      // Se elige NUL justamente porque no puede aparecer en una descripción.
      // Guard en __tests__/source-nul-bytes.test.ts.
      const naturalKey = (descripcion: string | null, inventarioId: string | null) =>
        `${(descripcion || "").trim().toLowerCase()}\u0000${inventarioId ?? ""}`
      // Procedencia del catálogo. Se rastrea SIEMPRE (no sólo cuando el rol no
      // ve costos) porque el borrar-y-reinsertar de acá perdía
      // catalogo_item_id / variante_id / variante_etiqueta en cada PUT, y esas
      // columnas son lo que vincula la línea con el ítem del catálogo que la
      // originó: sin ellas la cotización queda huérfana de su procedencia en el
      // PDF, en el analytics de "comprados juntos" y en cualquier lectura que
      // parta del catálogo.
      //
      // (La restitución de stock NO depende de esto: vive en
      // catalogo_reservas_cotizacion, que el PUT no toca. Ver migración 315.)
      type StoredItemOrigen = {
        catalogoItemId: string | null
        varianteId: string | null
        varianteEtiqueta: string | null
        comentarioCliente: string | null
        adjuntos: string[]
        clase: "SERVICIO" | "REPUESTO" | null
      }
      const origenById = new Map<string, StoredItemOrigen>()
      const origenByNaturalKey = new Map<string, StoredItemOrigen | null>()

      const existingItemsById = new Map<string, StoredItemCost>()
      // null marks an ambiguous key: several rows share it and disagree.
      const existingItemsByNaturalKey = new Map<string, StoredItemCost | null>()
      const inventarioCostoById = new Map<string, number | null>()

      const { data: existingItemRows, error: existingItemsError } = await supabaseAdmin
        .from("items_cotizacion")
        // "*": la columna `clase` (457) puede faltar y no tiene que romper la edición.
        .select("*")
        .eq("cotizacion_id", id)
      if (existingItemsError) throw existingItemsError

      // Which stored row each requested line continues (by id, then by natural key: ids change on
      // every save). Only for the currency snapshot; costs and catalog origin keep their own maps.
      const filasPorId = new Map<string, FilaGuardada>()
      const filasPorClave = new Map<string, FilaGuardada | null>()
      for (const r of (existingItemRows || []) as Array<FilaGuardada & { id: string; descripcion: string | null }>) {
        filasPorId.set(r.id, r)
        const clave = naturalKey(r.descripcion, r.inventario_id ?? null)
        const previa = filasPorClave.get(clave)
        const coincide =
          previa &&
          (previa.moneda_origen ?? null) === (r.moneda_origen ?? null) &&
          Number(previa.precio_origen ?? 0) === Number(r.precio_origen ?? 0) &&
          Number(previa.precio_unitario ?? 0) === Number(r.precio_unitario ?? 0) &&
          Number(previa.costo_unitario ?? -1) === Number(r.costo_unitario ?? -1)
        filasPorClave.set(clave, !filasPorClave.has(clave) || coincide ? r : null)
      }
      const filaGuardadaDe = (item: (typeof data.items)[number]): FilaGuardada | undefined =>
        item.id
          ? filasPorId.get(item.id) ?? filasPorClave.get(naturalKey(item.descripcion, item.inventarioId ?? null)) ?? undefined
          : undefined

      // Only NEW catalog lines are checked: a stored line already carries a local price,
      // so editing a quote keeps working if its item later switched to a foreign currency. An id
      // the request lists more times than the stored quote has it brings a new line: checked.
      const enDivisa = await rechazarItemsEnDivisa({
        organizationId: organizationId!,
        inventarioIds: idsConLineasNuevas(
          data.items.map((i) => i.inventarioId),
          (existingItemRows || []).map((r: any) => r.inventario_id)
        ),
        servicioIds: idsConLineasNuevas(
          data.items.map((i) => i.servicioId),
          (existingItemRows || []).map((r: any) => r.servicio_id)
        ),
      })

      // Multimoneda S7: a quote that neither has nor receives a foreign-currency line keeps the
      // path it always had. A quote that has one keeps its own rate; otherwise today's applies.
      const teniaDivisa = (existingItemRows || []).some((r: any) => r.moneda_origen)
      const tipoCambioGuardado = Number(existing.tipo_cambio) > 0 ? Number(existing.tipo_cambio) : null
      const divisa = enDivisa || teniaDivisa || data.items.some((i) => i.moneda)
        ? await resolverDivisaPresupuesto({
            organizationId: organizationId!,
            lineas: data.items,
            guardadas: data.items.map(filaGuardadaDe),
            documento: teniaDivisa && tipoCambioGuardado
              ? { tipoCambio: tipoCambioGuardado, fuente: existing.tipo_cambio_fuente ?? null }
              : null,
            rechazo: enDivisa,
          })
        : null
      if (divisa && !divisa.ok) return divisa.respuesta
      const lineasDivisa = divisa?.lineas ?? []
      const cotizacionDivisa = divisa?.cotizacion ?? null
      if (cotizacionDivisa) {
        updateData.tipo_cambio = cotizacionDivisa.tipoCambio
        updateData.tipo_cambio_fuente = cotizacionDivisa.fuente
        if (cotizacionDivisa.en) updateData.tipo_cambio_en = cotizacionDivisa.en
      } else if (teniaDivisa) {
        // Se quitaron todas las líneas en divisa: la cotización ya no describe nada.
        updateData.tipo_cambio = null
        updateData.tipo_cambio_fuente = null
        updateData.tipo_cambio_en = null
      }

      for (const row of existingItemRows || []) {
        const stored: StoredItemCost = {
          costoUnitario: row.costo_unitario != null ? Number(row.costo_unitario) : null,
          inventarioId: row.inventario_id ?? null,
        }
        const origen: StoredItemOrigen = {
          catalogoItemId: row.catalogo_item_id ?? null,
          varianteId: row.variante_id ?? null,
          varianteEtiqueta: row.variante_etiqueta ?? null,
          comentarioCliente: row.comentario_cliente ?? null,
          adjuntos: adjuntosDeLinea(row.adjuntos),
          clase: row.clase ?? null,
        }
        const key = naturalKey(row.descripcion, stored.inventarioId)

        origenById.set(row.id, origen)
        if (origenByNaturalKey.has(key)) {
          // Misma regla que para el costo: sólo un desacuerdo inutiliza la
          // clave. Dos líneas iguales que apuntan al mismo item/variante dan la
          // misma respuesta por cualquier camino.
          const previo = origenByNaturalKey.get(key)
          if (
            !previo ||
            previo.catalogoItemId !== origen.catalogoItemId ||
            previo.varianteId !== origen.varianteId
          ) {
            origenByNaturalKey.set(key, null)
          }
        } else {
          origenByNaturalKey.set(key, origen)
        }

        if (canViewCosts) continue

        existingItemsById.set(row.id, stored)
        if (existingItemsByNaturalKey.has(key)) {
          // Duplicated lines that agree on cost resolve to the same answer
          // either way, so only a disagreement makes the key unusable.
          const previous = existingItemsByNaturalKey.get(key)
          if (!previous || previous.costoUnitario !== stored.costoUnitario) {
            existingItemsByNaturalKey.set(key, null)
          }
        } else {
          existingItemsByNaturalKey.set(key, stored)
        }
      }

      const SIN_ORIGEN: StoredItemOrigen = {
        catalogoItemId: null,
        varianteId: null,
        varianteEtiqueta: null,
        comentarioCliente: null,
        adjuntos: [],
        clase: null,
      }
      const findOrigen = (item: (typeof data.items)[number]): StoredItemOrigen => {
        if (!item.id) return SIN_ORIGEN
        const byId = origenById.get(item.id)
        if (byId) return byId
        return (
          origenByNaturalKey.get(naturalKey(item.descripcion, item.inventarioId ?? null)) ??
          SIN_ORIGEN
        )
      }

      const findStoredItem = (item: (typeof data.items)[number]): StoredItemCost | undefined => {
        if (!item.id) return undefined
        const byId = existingItemsById.get(item.id)
        if (byId) return byId
        return existingItemsByNaturalKey.get(
          naturalKey(item.descripcion, item.inventarioId ?? null)
        ) ?? undefined
      }

      if (!canViewCosts) {
        const inventarioIdsNeedingLookup = Array.from(new Set(
          data.items
            .filter((item) => {
              const stored = findStoredItem(item)
              const linkChanged = stored ? stored.inventarioId !== (item.inventarioId ?? null) : true
              return linkChanged && !!item.inventarioId
            })
            .map((item) => item.inventarioId as string)
        ))
        if (inventarioIdsNeedingLookup.length > 0) {
          const { data: invRows, error: invError } = await supabaseAdmin
            .from("inventario")
            .select("id, precio_compra")
            .eq("organization_id", organizationId!)
            .in("id", inventarioIdsNeedingLookup)
          if (invError) throw invError
          for (const row of invRows || []) {
            inventarioCostoById.set(row.id, row.precio_compra != null ? Number(row.precio_compra) : null)
          }
        }
      }

      const resolveCostoUnitario = (item: (typeof data.items)[number]): number | null => {
        if (canViewCosts) return item.costoUnitario ?? null
        const stored = findStoredItem(item)
        if (stored && stored.inventarioId === (item.inventarioId ?? null)) {
          return stored.costoUnitario
        }
        if (item.inventarioId) return inventarioCostoById.get(item.inventarioId) ?? null
        return null
      }

      const items = data.items.map((pedido, i) => {
        const enOrigen = lineasDivisa[i]
        const item = enOrigen ? { ...pedido, precioUnitario: enOrigen.precioLocal } : pedido
        return {
          ...item,
          subtotal: calcItemNeto(item),
          // Artículo en divisa: el costo lo resuelve la conversión (nunca el número crudo en divisa).
          costoUnitario: enOrigen?.costoLocal !== undefined ? enOrigen.costoLocal : resolveCostoUnitario(item),
          origen: findOrigen(item),
        }
      })
      const subtotalNeto = items.reduce((sum, item) => sum + item.subtotal, 0)

      let descGlobal = 0
      if (descGlobalValor > 0) {
        descGlobal = descGlobalTipo === "fijo"
          ? Math.min(descGlobalValor, subtotalNeto)
          : subtotalNeto * (descGlobalValor / 100)
      }
      const subtotalGravable = subtotalNeto - descGlobal
      const iva = subtotalGravable * (ivaPct / 100)
      const total = subtotalGravable + iva

      updateData.subtotal = subtotalNeto
      updateData.iva = iva
      updateData.total = total

      if (modoAceptada === "PEDIR_FIRMA") {
        // Primero se reclama la transición, condicionada a que siga ACEPTADA:
        // si en el medio se convirtió en venta o se rechazó, no se toca nada.
        // Una fecha válida elegida en el formulario manda; si no hay, o la que
        // queda ya pasó, se asigna la validez por defecto de la organización.
        const fechaDelFormularioValida = !!data.fechaVencimiento && !vencimientoVencido
        const nuevoVencimiento =
          !fechaDelFormularioValida &&
          (vencimientoVencido || !existing.fecha_vencimiento || new Date(existing.fecha_vencimiento) < new Date())
            ? await vencimientoPorDefecto(organizationId!)
            : undefined
        const { data: reclamada, error: reclamoErr } = await supabaseAdmin
          .from("cotizaciones")
          .update({
            estado: "ENVIADA",
            firma_aprobacion: null,
            firma_mime: null,
            fecha_aprobacion: null,
            ...(nuevoVencimiento ? { fecha_vencimiento: nuevoVencimiento } : {}),
          })
          .eq("id", id)
          .eq("estado", "ACEPTADA")
          .is("venta_id", null)
          .select("id")
        if (reclamoErr) throw reclamoErr
        if (!reclamada || reclamada.length === 0) {
          return NextResponse.json(
            { error: "La cotización cambió mientras se guardaba. Recargá para ver su estado actual." },
            { status: 409 }
          )
        }
        if (nuevoVencimiento) delete updateData.fecha_vencimiento

        // Un PRESUPUESTO nunca reservó. Para el resto, se libera según el libro
        // de movimientos de esta cotización (idempotente, migración 388).
        if (existing.tipo !== "PRESUPUESTO") {
          const { error: releaseErr } = await supabaseAdmin.rpc("liberar_items_cotizacion", {
            p_cotizacion_id: id,
            p_user_id: userId,
            p_motivo: "Cotización modificada: vuelve a pedir la firma del cliente",
          })
          if (releaseErr) {
            console.error("Error releasing stock reservations (PEDIR_FIRMA):", releaseErr)
          }
        }
      }

      // Los items que se reemplazan. Se leen de nuevo, justo antes: los de arriba
      // pueden ser de antes de otro guardado (doble click), y quedarían los dos.
      const { data: previos, error: previosErr } = await supabaseAdmin
        .from("items_cotizacion")
        .select("*")
        .eq("cotizacion_id", id)
      if (previosErr) throw previosErr
      const itemsAnteriores = (previos || []) as Array<Record<string, unknown> & { id: string }>

      const respuestaItemsNoGuardados = (err: unknown) => {
        console.error("Error guardando los items de la cotización:", err)
        return NextResponse.json(
          {
            error: modoAceptada === "PEDIR_FIRMA"
              ? "No se pudieron guardar los ítems. Quedaron los anteriores, pero el cliente tiene que firmar de nuevo."
              : "No se pudieron guardar los ítems. El presupuesto quedó como estaba.",
          },
          { status: 500 }
        )
      }

      // Primero entran los nuevos y después salen los anteriores: si falla
      // cualquiera de los dos pasos, el presupuesto no se queda sin items.
      const { data: insertados, error: insertItemsErr } = items.length === 0
        ? { data: [], error: null }
        : await supabaseAdmin
        .from("items_cotizacion")
        .insert(
          items.map((item: any, i: number) => ({
            cotizacion_id: id,
            descripcion: item.descripcion,
            cantidad: item.cantidad,
            precio_unitario: item.precioUnitario,
            costo_unitario: item.costoUnitario,
            subtotal: item.subtotal,
            unidad: item.unidad || "Unidad",
            descuento_tipo: item.descuentoTipo || "porcentaje",
            descuento_valor: item.descuentoValor || 0,
            inventario_id: item.inventarioId || null,
            servicio_id: item.servicioId || null,
            tipo_repuesto: item.tipoRepuesto || "NO_APLICA",
            // Sin la clave en el pedido (una pestaña vieja), se conserva la marca guardada.
            ...(item.clase === undefined
              ? item.origen.clase ? { clase: item.origen.clase } : {}
              : item.clase ? { clase: item.clase } : {}),
            // Procedencia del catálogo: se repone tal cual estaba. Sin esto,
            // editar una solicitud del catálogo la desvincula de su ítem y de
            // su variante, y su stock ya no se puede devolver.
            catalogo_item_id: item.origen.catalogoItemId,
            variante_id: item.origen.varianteId,
            variante_etiqueta: item.origen.varianteEtiqueta,
            // Comentario y fotos del cliente: mismo motivo, se perdían en
            // cada edición.
            comentario_cliente: item.origen.comentarioCliente,
            adjuntos: item.origen.adjuntos,
            ...columnasDivisa(lineasDivisa[i], cotizacionDivisa?.tipoCambio ?? null),
          }))
        )
        .select("id")
      if (insertItemsErr) return respuestaItemsNoGuardados(insertItemsErr)
      const idsNuevos = (insertados || []).map((r) => r.id as string)

      const { error: deleteItemsErr } = await quitarItems(id, itemsAnteriores.map((r) => r.id))
      if (deleteItemsErr) {
        const { error: limpiezaErr } = await quitarItems(id, idsNuevos)
        if (limpiezaErr) {
          console.error(`[cotizaciones] MANUAL ATTENTION: quedaron items duplicados en ${id}`, limpiezaErr)
        }
        return respuestaItemsNoGuardados(deleteItemsErr)
      }
      deshacerItems = () => restaurarItems(id, itemsAnteriores, idsNuevos)

      // Sigue ACEPTADA: la reserva tiene que describir los items nuevos.
      if (modoAceptada === "MANTENER" && existing.tipo !== "PRESUPUESTO") {
        const { error: reserveErr } = await supabaseAdmin.rpc("reservar_items_cotizacion", {
          p_cotizacion_id: id,
          p_user_id: userId || "system",
        })
        if (reserveErr) {
          await deshacerItems()
          const sinStock =
            reserveErr.code === "P0003" || (reserveErr.message ?? "").toLowerCase().includes("stock insuficiente")
          return NextResponse.json(
            {
              error: sinStock
                ? `No hay stock para reservar los items nuevos: ${reserveErr.message}. La cotización quedó como estaba.`
                : "No se pudo reservar el stock de los items nuevos. La cotización quedó como estaba.",
            },
            { status: sinStock ? 409 : 500 }
          )
        }
        deshacerItems = async () => {
          await restaurarItems(id, itemsAnteriores, idsNuevos)
          // La reserva vuelve a describir los items de antes.
          const { error: volverErr } = await supabaseAdmin.rpc("reservar_items_cotizacion", {
            p_cotizacion_id: id,
            p_user_id: userId || "system",
          })
          if (volverErr) {
            console.error(`[cotizaciones] MANUAL ATTENTION: la reserva de ${id} no coincide con sus items`, volverErr)
          }
        }
      }
    }

    // Update cotizacion. Si cambia el estado, el UPDATE se condiciona al estado
    // leído: dos pedidos simultáneos (rechazar mientras el cliente aprueba, o un
    // doble click) no pueden aplicar los dos su transición y sus efectos.
    const updateQuery = supabaseAdmin
      .from("cotizaciones")
      .update(updateData)
      .eq("id", id)
    const { data: filasActualizadas, error: updateError } = cambiaEstado
      ? await updateQuery.eq("estado", existing.estado).select("id")
      : await updateQuery

    if (updateError) {
      await deshacerItems?.()
      throw updateError
    }
    if (cambiaEstado && Array.isArray(filasActualizadas) && filasActualizadas.length === 0) {
      await deshacerItems?.()
      return NextResponse.json(
        { error: "La cotización cambió de estado mientras se guardaba. Recargá para ver su estado actual." },
        { status: 409 }
      )
    }

    // ── El puntero `reemplazada_por` de la original, en las dos direcciones ──
    //
    // Este PUT es la otra puerta por la que una revisión se envía: el botón
    // "Enviar y compartir" de la lista no pasa por /enviar (eso manda el mail),
    // manda `estado: "ENVIADA"` acá. Si la marca sólo viviera en /enviar, una
    // revisión compartida por link nunca reemplazaría a su original y la orden
    // contaría las dos versiones.
    //
    // Y al revés: rechazar la revisión la saca del presupuesto por RECHAZADA,
    // pero la original sigue apuntada como reemplazada — quedan las dos fuera y
    // el próximo recálculo deja la orden en 0 aunque la firma de la original
    // siga siendo el acuerdo vigente.
    //
    // Ambas van ANTES del recálculo de abajo: al revés, la suma es la de antes.
    let originalRestaurada: string | null = null
    if (existing.revision_de) {
      if (data.estado === "ENVIADA") {
        await marcarOriginalReemplazada(
          { id, revision_de: existing.revision_de },
          organizationId!
        )
      } else if (data.estado === "RECHAZADA") {
        originalRestaurada = await restaurarOriginalDeRevision(
          { id, revision_de: existing.revision_de },
          organizationId!
        )
      }
    }

    // Recalc presupuesto en órdenes afectadas (items o reasignación de orden_id)
    const ordenesARecalcular = new Set<string>()
    // Un cambio pelado de estado no recalcula nada (a propósito). Pero si acá se
    // restauró una original, la cifra restaurada no aparece sola: hay que
    // recalcular para que el presupuesto de la orden vuelva a valer lo firmado.
    if (originalRestaurada && existing.orden_id) {
      ordenesARecalcular.add(existing.orden_id)
    }
    if (ordenIdChanged) {
      if (oldOrdenId) ordenesARecalcular.add(oldOrdenId)
      if (newOrdenId) ordenesARecalcular.add(newOrdenId)
    }
    if (data.items && updateData.total != null) {
      const efectiva = ordenIdChanged ? newOrdenId : oldOrdenId
      if (efectiva) ordenesARecalcular.add(efectiva)
    }
    let aviso: string | null = null
    for (const oid of ordenesARecalcular) {
      if (!(await recalcPresupuestoOrden(oid, organizationId!, userId))) aviso = AVISO_MONTO_ORDEN
    }

    // Liberar reservas al rechazar una cotización ACEPTADA.
    //
    // Con la migración 315 aplicada, las del catálogo ya las liberó el trigger
    // cotizaciones_liberar_reserva_catalogo, que devuelve exactamente lo que
    // dice el libro de movimientos. liberar_items_cotizacion NO mira ese libro:
    // libera LEAST(item.cantidad, inventario.stock_reservado) leyendo la fila
    // del producto, y ese stock_reservado es el global de todas las
    // cotizaciones. Correr las dos sobre la misma cotización libera de más y se
    // come la reserva de OTRA que esté reteniendo ese producto — y el
    // HAVING > 0 de reserva_cotizacion_pendiente esconde el negativo, así que
    // falla en silencio. Por eso no alcanza con dejarla como respaldo ciego:
    // no es idempotente.
    //
    // Pero el código llega a producción al mergear y la migración se corre A
    // MANO después. En esa ventana el trigger no existe, y si la ruta tampoco
    // libera, rechazar una cotización del catálogo ACEPTADA deja stock_reservado
    // inflado sin camino de vuelta (esta rama no trae barrido de rescate).
    //
    // Se resuelve detectando el estado del mundo en vez de asumirlo: se intenta
    // la RPC nueva y, si la función no existe, estamos antes de la migración y
    // corresponde el camino viejo. Mismo patrón que ya usan las rutas de
    // aprobar y convertir-venta.
    if (data.estado === "RECHAZADA" && existing.estado === "ACEPTADA") {
      let usarCaminoLegacy = existing.origen !== "CATALOGO_PUBLICO"

      if (!usarCaminoLegacy) {
        // Post-migración esto es un no-op real: el trigger ya neteó el libro a
        // cero. Sirve sólo como sonda de si la 315 está aplicada.
        const { error: rpcError } = await supabaseAdmin.rpc("liberar_reserva_catalogo", {
          p_cotizacion_id: id,
          p_motivo: "Cotización rechazada",
        })
        if (rpcError) {
          if (isFunctionMissingError(rpcError)) {
            usarCaminoLegacy = true
          } else {
            console.error("Error liberando reserva del catálogo:", rpcError)
          }
        }
      }

      // Un PRESUPUESTO nunca reservó al aprobarse (aprobar_cotizacion_atomica
      // solo reserva si tipo <> 'PRESUPUESTO'): no hay nada que devolver, y
      // antes de la migración 388 liberar_items_cotizacion le restaría el
      // stock_reservado a otra cotización u orden que sí lo tiene tomado.
      // Desde la 388 la función libera según el libro de movimientos de esta
      // cotización, así que esto queda como defensa en profundidad.
      if (usarCaminoLegacy && existing.tipo !== "PRESUPUESTO") {
        const { error: releaseErr } = await supabaseAdmin.rpc("liberar_items_cotizacion", {
          p_cotizacion_id: id,
          p_user_id: userId,
          p_motivo: "Cotización rechazada",
        })
        if (releaseErr) {
          console.error("Error releasing stock reservations:", releaseErr)
        }
      }
    }

    // Para el resto de los finales (borrado, rechazo desde los portales
    // públicos) la reserva del catálogo la devuelve el trigger
    // cotizaciones_liberar_reserva_catalogo (migración 315) al entrar en estado
    // terminal. Va en la tabla y no acá porque son cuatro las rutas que matan
    // una cotización y una ya se había olvidado de llamar.

    // Si cambió a ENVIADA y está vinculada a una orden, transicionar a PRESUPUESTADO.
    // Un informe tecnico es la excepcion: no hay presupuesto que esperar, asi que
    // la orden se queda donde esta hasta que el cliente retire el equipo.
    if (data.estado === "ENVIADA") {
      const { data: cotWithOrder } = await supabaseAdmin
        .from("cotizaciones")
        .select("orden_id, total, veredicto")
        .eq("id", id)
        .single()

      const { count: itemsCount } = await supabaseAdmin
        .from("items_cotizacion")
        .select("id", { count: "exact", head: true })
        .eq("cotizacion_id", id)

      const emiteInforme = esInforme({
        cantidadItems: itemsCount || 0,
        veredicto: cotWithOrder?.veredicto,
      })

      if (cotWithOrder?.orden_id && !emiteInforme) {
        const validStates = ["RECIBIDO", "EN_DIAGNOSTICO"]
        const { data: ordenActual } = await supabaseAdmin
          .from("ordenes_servicio")
          .select("id, estado")
          .eq("id", cotWithOrder.orden_id)
          .single()

        if (ordenActual && validStates.includes(ordenActual.estado)) {
          const estadoAnterior = ordenActual.estado
          const { monto: totalPresupuesto } = await montoCalculadoDeOrden(cotWithOrder.orden_id)
          await supabaseAdmin
            .from("ordenes_servicio")
            .update({
              estado: "PRESUPUESTADO",
              presupuesto: totalPresupuesto,
              costo_final: totalPresupuesto,
            })
            .eq("id", ordenActual.id)

          await supabaseAdmin.from("orden_eventos").insert({
            orden_id: ordenActual.id,
            organization_id: organizationId,
            tipo: "CAMBIO_ESTADO",
            estado_anterior: estadoAnterior,
            estado_nuevo: "PRESUPUESTADO",
            descripcion: "Cotización compartida con el cliente",
            metadata: { cotizacionId: id },
          })
        }
      }
    }

    // Get updated cotizacion
    const { data: cotizacion } = await supabaseAdmin
      .from("cotizaciones")
      .select(`
        *,
        ordenes_servicio!cotizaciones_orden_id_fkey (
          id, numero_orden, dispositivo,
          clientes (*)
        ),
        clientes (*),
        sectores_cliente (id, nombre),
        items_cotizacion (*)
      `)
      .eq("id", id)
      .single()

    // Audit log
    const audit = createAuditLogger(organizationId!, userId!, request)
    audit.update("cotizaciones", id, {}, {
      estado: data.estado,
      items_updated: !!data.items,
      total: cotizacion?.total,
      ...(modoAceptada ? { editada_aceptada: modoAceptada } : {}),
    })

    return NextResponse.json({
      ...conTelefonoSegunPermiso(formatCotizacion(cotizacion, canViewCotizacionCosts(role)), await puedeVerTelefonoClientes(role, organizationId!)),
      ...(aviso ? { aviso } : {}),
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error updating cotizacion:", error)
    return NextResponse.json(
      { error: "Error al actualizar cotización" },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, userId, role } = await requireAuth()
    if (error) return error

    if (role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo administradores pueden eliminar cotizaciones" },
        { status: 403 }
      )
    }

    const { id } = await params

    // Verify cotizacion via organization_id
    const { data: cotizacion, error: fetchError } = await supabaseAdmin
      .from("cotizaciones")
      .select("id, estado, organization_id, orden_id, revision_de")
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .single()

    if (fetchError || !cotizacion) {
      return NextResponse.json(
        { error: "Cotización no encontrada" },
        { status: 404 }
      )
    }

    if (cotizacion.estado === "ACEPTADA") {
      return NextResponse.json(
        { error: "No se puede eliminar una cotización aceptada" },
        { status: 400 }
      )
    }

    // Bug #6a: no se puede borrar la última cotización activa de una orden
    // APROBADA (dejaría la orden sin presupuesto y forzaría un regreso inválido
    // APROBADO -> EN_DIAGNOSTICO). El staff debe cancelar o mover la orden primero.
    if (cotizacion.orden_id) {
      const otrasCots = await cotizacionesVigentesDeOrden(cotizacion.orden_id, id)
      if (otrasCots.length === 0) {
        const { data: ordenAprob } = await supabaseAdmin
          .from("ordenes_servicio")
          .select("estado")
          .eq("id", cotizacion.orden_id)
          .single()
        if (ordenAprob?.estado === "APROBADO") {
          return NextResponse.json(
            {
              error:
                "No se puede borrar la última cotización de una orden aprobada. Cancelá o mové la orden primero.",
            },
            { status: 400 }
          )
        }
      }
    }

    // Soft-delete
    const { error: deleteError } = await supabaseAdmin
      .from("cotizaciones")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", id)

    if (deleteError) {
      throw deleteError
    }

    // El soft-delete de arriba dispara cotizaciones_liberar_reserva_catalogo,
    // que devuelve la reserva. Ver migración 315, parte 7.

    // Borrar una revisión es la tercera forma de matarla (las otras dos son el
    // rechazo del staff y el del cliente desde el link público), y deja el mismo
    // agujero: la original quedaría apuntada como reemplazada por una fila que
    // ya no existe, fuera del presupuesto para siempre. Va antes del recálculo
    // de abajo, que es el que hace aterrizar la cifra restaurada.
    await restaurarOriginalDeRevision(
      { id, revision_de: cotizacion.revision_de },
      organizationId!
    )

    // Si la cotización estaba vinculada a una orden, recalcular presupuesto con cotizaciones restantes
    let montoGuardado = true
    if (cotizacion.orden_id) {
      const { data: orden } = await supabaseAdmin
        .from("ordenes_servicio")
        .select("id, estado")
        .eq("id", cotizacion.orden_id)
        .single()

      if (orden) {
        const { monto: totalPresupuesto, cotizaciones: cantidad } = await montoCalculadoDeOrden(cotizacion.orden_id)

        // Con servicios o repuestos sueltos el monto sigue siendo esas líneas (421).
        if (cantidad > 0 || totalPresupuesto > 0) {
          montoGuardado = await escribirMontoOrden(cotizacion.orden_id, totalPresupuesto)
        } else if (orden.estado === "PRESUPUESTADO") {
          // No quedan cotizaciones activas: revertir a EN_DIAGNOSTICO solo desde
          // PRESUPUESTADO (APROBADO ya fue bloqueado antes del borrado — bug #6a)
          await revertirOrdenSinPresupuestoActivo(
            cotizacion.orden_id,
            organizationId!,
            orden.estado,
            "Cotización eliminada: se removió el último presupuesto activo de la orden",
            userId
          )
        } else {
          // Otros estados: solo limpiar montos
          montoGuardado = await escribirMontoOrden(cotizacion.orden_id, null)
        }
      }
    }

    // Audit log
    const audit = createAuditLogger(organizationId!, userId!, request)
    audit.delete("cotizaciones", id, {
      numero_cotizacion: cotizacion.estado,
      estado: cotizacion.estado,
    })

    return NextResponse.json({
      message: "Cotización eliminada",
      ...(montoGuardado ? {} : { aviso: AVISO_MONTO_ORDEN }),
    })
  } catch (error) {
    console.error("Error deleting cotizacion:", error)
    return NextResponse.json(
      { error: "Error al eliminar cotización" },
      { status: 500 }
    )
  }
}

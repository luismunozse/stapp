import { rechazarItemsEnDivisa } from "@/lib/currency/bloqueo-divisa.server"
import { camposDivisa, columnasDivisa } from "@/lib/currency/presupuesto-divisa"
import { resolverDivisaPresupuesto } from "@/lib/currency/presupuesto-divisa.server"
import { NextResponse } from "next/server"
import { MAX_CLIENTES_EN_BUSQUEDA } from "@/lib/busqueda-clientes"
import { validarClienteYSector } from "@/lib/referencias-cliente"
import { requireAuth, canViewCotizacionCosts } from "@/lib/auth-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { getNextQuoteNumber } from "@/lib/counters"
import { parsePagination } from "@/lib/api-utils"
import { createAuditLogger } from "@/lib/audit"
import { hasPlanFeature } from "@/lib/subscriptions"
import { dateOnlyToNoonUtcISO, dateNumberInTimeZone, DEFAULT_TIMEZONE } from "@/lib/timezone"
import { AVISO_MONTO_ORDEN, montoCalculadoDeOrden } from "@/lib/cotizacion-presupuesto"
import { validarInforme, veredictoSchema, causaDanoSchema } from "@/lib/cotizacion-informe"
import { randomBytes } from "crypto"
import { z } from "zod"
import { CLASES_RENGLON } from "@/lib/reportes/clasificacion-ingresos"
import { rejectIfPractica } from "@/lib/onboarding/practica"
import { adjuntosDeLinea } from "@/lib/cotizaciones/adjuntos-linea"
import {
  aplicarAlcanceOrdenes,
  ordenEnAlcance,
  resolverAlcanceOrdenesDeSesion,
  resolverAlcanceOrdenesPorId,
} from "@/lib/ordenes/alcance-lectura"

const itemSchema = z.object({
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
  // Repuesto de la orden que esta línea ya cobra ("Desde repuestos").
  repuestoOrdenId: z.string().optional(),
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
  dispositivo: z.string().min(1, "Dispositivo requerido"),
  tipoDispositivoId: z.string().optional().nullable(),
  tipoDispositivo: z.string().optional().nullable(),
  marca: z.string().optional().nullable(),
  modelo: z.string().optional().nullable(),
  color: z.string().optional().nullable(),
  imei: z.string().optional().nullable(),
  numeroSerie: z.string().optional().nullable(),
  // El equipo no ingresó al taller: el PDF y el link lo aclaran (presupuesto sin revisar).
  sinRevisar: z.boolean().optional(),
  problemaReportado: z.string().min(1, "Problema reportado requerido"),
  condiciones: condicionesSchema,
})

const checklistSchema = z.object({
  templateId: z.string(),
  tipoDispositivoId: z.string().optional().nullable(),
  valores: z.record(z.string(), z.union([z.boolean(), z.string(), z.null()])),
  notas: z.string().optional().nullable(),
})

const cotizacionSchema = z.object({
  tipo: z.enum(["ORDEN", "PRESUPUESTO"]).default("ORDEN"),
  ordenId: z.string().optional(),
  clienteId: z.string().optional(),
  sectorId: z.string().optional(),
  // Sin .min(1): una cotizacion sin items es un informe tecnico. La regla que
  // decide cuando eso es valido vive en validarInforme (lib/cotizacion-informe).
  items: z.array(itemSchema),
  notas: z.string().optional(),
  fechaVencimiento: z.string().optional(),
  terminos: z.string().optional(),
  descuentoGlobalTipo: z.enum(["porcentaje", "fijo"]).optional(),
  descuentoGlobalValor: z.number().min(0).optional(),
  ivaPorcentaje: z.number().min(0).max(100).optional(),
  tipoCambio: z.number().positive().optional(),
  equipo: equipoSchema.optional(),
  checklist: checklistSchema.optional(),
  veredicto: veredictoSchema.nullable().optional(),
  diagnosticoTecnico: z.string().max(4000).nullable().optional(),
  causaDano: causaDanoSchema.nullable().optional(),
  presentadoAnte: z.string().max(200).nullable().optional(),
}).superRefine((data, ctx) => {
  const mensaje = validarInforme({
    cantidadItems: data.items.length,
    veredicto: data.veredicto,
    diagnosticoTecnico: data.diagnosticoTecnico,
    causaDano: data.causaDano,
  })
  if (mensaje) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: mensaje, path: ["items"] })
  }
})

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
    vistoAt: c.visto_at || null,
    vistoCount: c.visto_count || 0,
    motivoRechazo: c.motivo_rechazo || null,
    origen: c.origen || null,
    tipoCambio: c.tipo_cambio || null,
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
    clienteNombre: cliente?.nombre || null,
    clienteEmail: cliente?.email || null,
    clienteTelefono: cliente?.telefono || null,
    ordenNumero: orden?.numero_orden || null,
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

export async function GET(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    // Quotes linked to an order follow that order's branch scope. cotizaciones
    // has no sucursal_id of its own, so quotes without an order stay as they were.
    const alcance = await resolverAlcanceOrdenesDeSesion({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    const { searchParams } = new URL(request.url)
    const ordenId = searchParams.get("ordenId")
    const estado = searchParams.get("estado")
    const search = searchParams.get("search")
    const clienteId = searchParams.get("clienteId")

    if (ordenId) {
      // Modo legacy: filtrar por orden_id con inner join
      let query = supabaseAdmin
        .from("cotizaciones")
        .select(`
          *,
          ordenes_servicio!cotizaciones_orden_id_fkey!inner (
            id, numero_orden, dispositivo, organization_id,
            clientes (*)
          ),
          sectores_cliente (id, nombre),
          items_cotizacion (*)
        `)
        .eq("orden_id", ordenId)
        .eq("ordenes_servicio.organization_id", organizationId!)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })

      if (estado) query = query.eq("estado", estado)
      if (role === "TECNICO") query = query.eq("created_by", userId!)
      query = aplicarAlcanceOrdenes(query, alcance, { referencedTable: "ordenes_servicio" })

      const { data: cotizaciones, error: dbError } = await query
      if (dbError) throw dbError

      const includeCosts = canViewCotizacionCosts(role)
      return NextResponse.json(
        conTelefonoSegunPermiso(cotizaciones?.map((c) => formatCotizacion(c, includeCosts)) || [], await puedeVerTelefonoClientes(role, organizationId!))
      )
    }

    // Modo standalone: filtrar por organization_id con LEFT join + paginacion
    const { page, limit, offset } = parsePagination(searchParams)

    // Buscar por número de cotización o nombre de cliente.
    // Supabase no soporta OR cross-table en un select, así que resolvemos
    // los cliente_ids que matchean y armamos un or() con in-list.
    let filtroBusqueda: string | null = null
    let busquedaSoloNumero: string | null = null
    if (search) {
      const escaped = search.replace(/[%_]/g, "\\$&") // escape wildcards
      const { data: clientesMatch } = await supabaseAdmin
        .from("clientes")
        .select("id")
        .eq("organization_id", organizationId!)
        .ilike("nombre", `%${escaped}%`)
        .order("id", { ascending: false })
        .limit(MAX_CLIENTES_EN_BUSQUEDA)

      const clienteIds = (clientesMatch || []).map((c) => c.id)
      if (clienteIds.length > 0) {
        filtroBusqueda = `numero_cotizacion.ilike.%${escaped}%,cliente_id.in.(${clienteIds.join(",")})`
      } else {
        busquedaSoloNumero = `%${escaped}%`
      }
    }

    // `ordenInner` makes the join to the order mandatory (quotes without an
    // order drop out), which is what lets the branch scope filter on it.
    const construir = (ordenInner: boolean) => {
      let q = supabaseAdmin
        .from("cotizaciones")
        .select(`
        *,
        ordenes_servicio!cotizaciones_orden_id_fkey${ordenInner ? "!inner" : ""} (
          id, numero_orden, dispositivo, organization_id,
          clientes (*)
        ),
        clientes (*),
        sectores_cliente (id, nombre),
        items_cotizacion (*)
      `, { count: "exact" })
        .eq("organization_id", organizationId!)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })

      if (estado && estado !== "TODOS") q = q.eq("estado", estado)
      if (clienteId) q = q.eq("cliente_id", clienteId)
      if (filtroBusqueda) q = q.or(filtroBusqueda)
      if (busquedaSoloNumero) q = q.ilike("numero_cotizacion", busquedaSoloNumero)
      if (role === "TECNICO") q = q.eq("created_by", userId!)
      return q
    }

    let cotizaciones: any[] | null
    let total: number
    if (alcance.tipo === "todas") {
      const { data, error: dbError, count } = await construir(false).range(offset, offset + limit - 1)
      if (dbError) throw dbError
      cotizaciones = data
      total = count || 0
    } else {
      // Two disjoint sets, merged: quotes without an order (visible as before) and
      // quotes whose order is in scope. PostgREST cannot express "no order OR order
      // in scope" in one query, so each side fetches its first offset+limit rows,
      // which is enough to build the requested page of the merged, ordered list.
      const tope = offset + limit - 1
      const [sinOrden, conOrden] = await Promise.all([
        construir(false).is("orden_id", null).range(0, tope),
        aplicarAlcanceOrdenes(construir(true), alcance, { referencedTable: "ordenes_servicio" }).range(0, tope),
      ])
      if (sinOrden.error) throw sinOrden.error
      if (conOrden.error) throw conOrden.error
      cotizaciones = [...(sinOrden.data || []), ...(conOrden.data || [])]
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .slice(offset, offset + limit)
      total = (sinOrden.count || 0) + (conOrden.count || 0)
    }

    const includeCosts = canViewCotizacionCosts(role)
    const result = conTelefonoSegunPermiso(
      cotizaciones?.map((c) => formatCotizacion(c, includeCosts)) || [],
      await puedeVerTelefonoClientes(role, organizationId!)
    )

    return NextResponse.json({
      data: result,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    })
  } catch (error) {
    console.error("Error fetching cotizaciones:", error)
    return NextResponse.json(
      { error: "Error al obtener cotizaciones" },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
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

    const body = await request.json()
    const data = cotizacionSchema.parse(body)

    // Reglas por tipo:
    //   ORDEN       -> debe venir con ordenId o clienteId (flujo actual).
    //   PRESUPUESTO -> requiere clienteId + equipo (documento plano).
    if (data.tipo === "PRESUPUESTO") {
      if (!data.clienteId) {
        return NextResponse.json(
          { error: "Un presupuesto requiere un cliente" },
          { status: 400 }
        )
      }
      if (!data.equipo) {
        return NextResponse.json(
          { error: "Un presupuesto requiere los datos del equipo" },
          { status: 400 }
        )
      }
      if (data.ordenId) {
        return NextResponse.json(
          { error: "Un presupuesto plano no puede estar vinculado a una orden" },
          { status: 400 }
        )
      }
    } else {
      if (!data.ordenId && !data.clienteId) {
        return NextResponse.json(
          { error: "Se requiere una orden o un cliente" },
          { status: 400 }
        )
      }
    }

    let clienteIdForInsert: string | null = null

    if (data.ordenId) {
      const practica = await rejectIfPractica(data.ordenId, organizationId!)
      if (practica) return practica
      // La orden tiene que ser de la organización y estar en el alcance de
      // sucursal de quien cotiza: la cotización reescribe su presupuesto y su
      // costo_final, igual que el PUT al vincularla (ver [id]/route.ts).
      const { data: orden, error: ordenError } = await supabaseAdmin
        .from("ordenes_servicio")
        .select("id, organization_id, cliente_id, sucursal_id, tecnico_id")
        .eq("id", data.ordenId)
        .eq("organization_id", organizationId!)
        .single()

      const alcance = await resolverAlcanceOrdenesPorId({
        role,
        userId,
        userSucursalId: session!.user.sucursalId ?? null,
      })

      if (ordenError || !orden || !ordenEnAlcance(alcance, orden)) {
        return NextResponse.json(
          { error: "Orden no encontrada" },
          { status: 404 }
        )
      }
      clienteIdForInsert = orden.cliente_id
    }

    if (data.clienteId) {
      // Verificar que el cliente pertenece a la organización
      const { data: cliente, error: clienteError } = await supabaseAdmin
        .from("clientes")
        .select("id, organization_id")
        .eq("id", data.clienteId)
        .eq("organization_id", organizationId!)
        .single()

      if (clienteError || !cliente) {
        return NextResponse.json(
          { error: "Cliente no encontrado" },
          { status: 404 }
        )
      }
      clienteIdForInsert = data.clienteId
    }

    // El sector tiene que ser de ese cliente (y por lo tanto de la organización).
    if (data.sectorId) {
      const errorRef = clienteIdForInsert
        ? await validarClienteYSector(organizationId!, clienteIdForInsert, data.sectorId)
        : "Sector no válido para este cliente"
      if (errorRef) {
        return NextResponse.json({ error: errorRef }, { status: 400 })
      }
    }

    // Validate fecha_vencimiento is not in the past — comparado por DÍA calendario
    // en la tz de la org (evita rechazar "hoy" en el tramo 21:00-24:00 local, en
    // que el UTC del server ya es el día siguiente).
    if (data.fechaVencimiento) {
      const { data: orgTz } = await supabaseAdmin
        .from("organizations")
        .select("zona_horaria")
        .eq("id", organizationId!)
        .single()
      const tz = orgTz?.zona_horaria || DEFAULT_TIMEZONE
      const vencNum = dateNumberInTimeZone(dateOnlyToNoonUtcISO(data.fechaVencimiento), tz)
      const hoyNum = dateNumberInTimeZone(new Date(), tz)
      if (vencNum < hoyNum) {
        return NextResponse.json(
          { error: "La fecha de vencimiento no puede ser anterior a hoy" },
          { status: 400 }
        )
      }
    }

    // Multimoneda S7: a quote with nothing in a foreign currency keeps the path it always had.
    // Otherwise the server decides each line's currency and converts it at a single rate; with
    // the feature off the answer is this same 409.
    const enDivisa = await rechazarItemsEnDivisa({
      organizationId: organizationId!,
      inventarioIds: data.items.map((i) => i.inventarioId),
      servicioIds: data.items.map((i) => i.servicioId),
    })
    const divisa = enDivisa || data.items.some((i) => i.moneda)
      ? await resolverDivisaPresupuesto({ organizationId: organizationId!, lineas: data.items, rechazo: enDivisa })
      : null
    if (divisa && !divisa.ok) return divisa.respuesta
    const lineasDivisa = divisa?.lineas ?? []
    const cotizacionDivisa = divisa?.cotizacion ?? null
    const itemsPedidos = data.items.map((item, i) => {
      const enOrigen = lineasDivisa[i]
      return enOrigen ? { ...item, precioUnitario: enOrigen.precioLocal } : item
    })

    // Cost/margin data is ADMIN-only, uniformly (VENDEDOR included — they
    // have no cotizaciones nav access today, so losing cost entry here is
    // deliberate, not an oversight; see canViewCotizacionCosts). Non-admin
    // creators never see costoUnitario, so their client can't submit a
    // trustworthy value: derive it server-side from the linked inventario
    // record instead, and ignore whatever costoUnitario the client sent.
    // Free-text (non-linked) items from non-admin creators get null cost.
    const canViewCosts = canViewCotizacionCosts(role)
    const inventarioCostoById = new Map<string, number | null>()
    if (!canViewCosts) {
      const inventarioIds = Array.from(new Set(
        data.items.filter((item) => item.inventarioId).map((item) => item.inventarioId as string)
      ))
      if (inventarioIds.length > 0) {
        const { data: invRows, error: invError } = await supabaseAdmin
          .from("inventario")
          .select("id, precio_compra")
          .eq("organization_id", organizationId!)
          .in("id", inventarioIds)
        if (invError) throw invError
        for (const row of invRows || []) {
          inventarioCostoById.set(row.id, row.precio_compra != null ? Number(row.precio_compra) : null)
        }
      }
    }

    // Calculate totals with discounts and IVA
    const ivaPct = data.ivaPorcentaje || 0
    const descGlobalTipo = data.descuentoGlobalTipo || "porcentaje"
    const descGlobalValor = data.descuentoGlobalValor || 0

    const items = itemsPedidos.map((item, i) => {
      // Artículo en divisa: su costo es el precio de compra convertido con la misma cotización.
      const costoDivisa = lineasDivisa[i]?.costoLocal
      return {
        ...item,
        subtotal: calcItemNeto(item),
        costoUnitario: costoDivisa !== undefined
          ? costoDivisa
          : canViewCosts
            ? (item.costoUnitario ?? null)
            : (item.inventarioId ? (inventarioCostoById.get(item.inventarioId) ?? null) : null),
      }
    })
    const subtotalNeto = items.reduce((sum, item) => sum + item.subtotal, 0)

    // Apply global discount
    let descGlobal = 0
    if (descGlobalValor > 0) {
      descGlobal = descGlobalTipo === "fijo"
        ? Math.min(descGlobalValor, subtotalNeto)
        : subtotalNeto * (descGlobalValor / 100)
    }
    const subtotalGravable = subtotalNeto - descGlobal
    const iva = subtotalGravable * (ivaPct / 100)
    const total = subtotalGravable + iva

    // Get quote number
    const numeroCotizacion = await getNextQuoteNumber(organizationId!)

    // Create cotizacion
    const publicToken = randomBytes(16).toString("hex")
    const { data: cotizacion, error: createError } = await supabaseAdmin
      .from("cotizaciones")
      .insert({
        orden_id: data.ordenId || null,
        cliente_id: clienteIdForInsert,
        sector_id: data.sectorId || null,
        organization_id: organizationId,
        numero_cotizacion: numeroCotizacion,
        public_token: publicToken,
        notas: data.notas || null,
        terminos: data.terminos || null,
        fecha_vencimiento: data.fechaVencimiento
          ? dateOnlyToNoonUtcISO(data.fechaVencimiento)
          : null,
        descuento_global_tipo: descGlobalTipo,
        descuento_global_valor: descGlobalValor,
        iva_porcentaje: ivaPct,
        subtotal: subtotalNeto,
        iva,
        total,
        tipo_cambio: cotizacionDivisa?.tipoCambio ?? (data.tipoCambio || null),
        ...(cotizacionDivisa
          ? { tipo_cambio_fuente: cotizacionDivisa.fuente, tipo_cambio_en: cotizacionDivisa.en }
          : {}),
        created_by: userId,
        tipo: data.tipo,
        equipo_snapshot: data.tipo === "PRESUPUESTO" ? data.equipo : null,
        checklist_snapshot: data.tipo === "PRESUPUESTO" ? data.checklist || null : null,
        veredicto: data.veredicto || null,
        diagnostico_tecnico: data.diagnosticoTecnico?.trim() || null,
        causa_dano: data.causaDano || null,
        presentado_ante: data.presentadoAnte?.trim() || null,
      })
      .select()
      .single()

    if (createError) {
      throw createError
    }

    // Create items
    const { error: itemsError } = await supabaseAdmin
      .from("items_cotizacion")
      .insert(
        items.map((item, i) => ({
          cotizacion_id: cotizacion.id,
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
          ...(item.clase ? { clase: item.clase } : {}),
          ...columnasDivisa(lineasDivisa[i], cotizacionDivisa?.tipoCambio ?? null),
        }))
      )

    if (itemsError) {
      await supabaseAdmin.from("cotizaciones").delete().eq("id", cotizacion.id)
      throw itemsError
    }

    // Los repuestos que pasaron al presupuesto dejan de sumar aparte. La orden ya
    // se validó contra la organización más arriba. Si falla se deshace el alta: la
    // orden quedaría cobrando esos repuestos dos veces.
    const repuestosIncluidos = data.items.flatMap((i) => (i.repuestoOrdenId ? [i.repuestoOrdenId] : []))
    if (data.ordenId && repuestosIncluidos.length > 0) {
      const { error: marcaError } = await supabaseAdmin
        .from("repuestos_orden")
        .update({ incluido_en_presupuesto: true })
        .eq("orden_id", data.ordenId)
        .in("id", repuestosIncluidos)
      if (marcaError) {
        await supabaseAdmin.from("cotizaciones").delete().eq("id", cotizacion.id)
        throw marcaError
      }
    }

    // Auto-fill presupuesto on the linked order — sum non-rejected cotizaciones for this orden
    let aviso: string | null = null
    if (data.ordenId) {
      // El presupuesto ya existe: un 500 acá invitaría a crearlo otra vez.
      try {
        const { monto: totalPresupuesto } = await montoCalculadoDeOrden(data.ordenId)
        const { error: montoError } = await supabaseAdmin
          .from("ordenes_servicio")
          .update({ presupuesto: totalPresupuesto, costo_final: totalPresupuesto })
          .eq("id", data.ordenId)
        if (montoError) throw montoError
      } catch (montoError) {
        console.error(`Error actualizando el monto de la orden ${data.ordenId}:`, montoError)
        aviso = AVISO_MONTO_ORDEN
      }
    }

    // Get complete cotizacion
    const { data: cotizacionCompleta } = await supabaseAdmin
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
      .eq("id", cotizacion.id)
      .single()

    // Audit log
    const audit = createAuditLogger(organizationId!, userId!, request)
    audit.create("cotizaciones", cotizacion.id, {
      numero_cotizacion: numeroCotizacion,
      total,
      cliente_id: clienteIdForInsert,
      items_count: items.length,
    })

    return NextResponse.json(
      {
        ...conTelefonoSegunPermiso(formatCotizacion(cotizacionCompleta, canViewCotizacionCosts(role)), await puedeVerTelefonoClientes(role, organizationId!)),
        ...(aviso ? { aviso } : {}),
      },
      { status: 201 }
    )
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error creating cotizacion:", error)
    return NextResponse.json(
      { error: "Error al crear cotización" },
      { status: 500 }
    )
  }
}

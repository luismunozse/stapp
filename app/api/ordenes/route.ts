import { NextResponse } from "next/server"
import { MAX_CLIENTES_EN_BUSQUEDA } from "@/lib/busqueda-clientes"
import { validarClienteYSector } from "@/lib/referencias-cliente"
import { randomBytes } from "crypto"
import {
  requireAuth,
  hasInventarioAccess,
  resolveVendedoresHabilitados,
  canViewCotizacionCosts,
  resolveTecnicosTomanOrdenes,
} from "@/lib/auth-utils"
import { ordenSeTomaPorTecnico } from "@/lib/ordenes/tomar"
import {
  aplicarCargosCuentaCorriente,
  resumenCobroDeFila,
  type CargoCuentaCorrienteOrden,
  type ResumenCobroOrden,
} from "@/lib/ordenes/resumen-cobro"
import { NOTAS_CREDITO_APLICADO_EMBED } from "@/lib/ordenes/pendiente"
import { supabaseAdmin } from "@/lib/supabase"
import { getNextOrderNumberByType } from "@/lib/counters"
import { createAuditLogger } from "@/lib/audit"
import { uploadOrderPhoto, base64ToBuffer } from "@/lib/storage"
import { enforcePlanLimit, isPlanLimitError, planLimitErrorResponse } from "@/lib/plan-limits"
import { formatOrden } from "@/lib/db-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { queueNotification } from "@/lib/notifications/queue"
import { despuesDeResponder } from "@/lib/despues-de-responder"
import { sucursalParaEscritura, sucursalParaLectura } from "@/lib/sucursal"
import {
  MENSAJE_TECNICO_OTRA_SUCURSAL,
  combinarOr,
  filtroListaTecnico,
  tecnicoAsignable,
  terminoDeBusquedaSeguro,
} from "@/lib/sucursal-ordenes"
import { z } from "zod"
import { tipoValidaImei } from "@/lib/tipos-dispositivo-config"
import { isValidImei } from "@/lib/imei"
import { resolveOperador } from "@/lib/operadores"
import { deletePracticeData } from "@/lib/onboarding/practica"
import { danoInputSchema, validarDanosParaTipo, MAX_DANOS_POR_ORDEN, mensajeErrorDanos } from "@/lib/ordenes/danos"
import { conIdempotenciaDeAlta } from "@/lib/idempotencia-alta"
import { checklistRecepcionSchema, guardarChecklistRecepcion } from "@/lib/ordenes/checklist-recepcion"
import { ESTADOS_ACTIVOS, COBRO_PENDIENTE_ESTADOS_COBRO, COBRO_PENDIENTE_ESTADOS_ORDEN } from "@/lib/ordenes/filtros-url"
import { ESTADOS_SIN_VENCIMIENTO_IN, limitesHoyUtc } from "@/lib/ordenes/vencimiento"
import { DEFAULT_TIMEZONE, dayRangeUtc } from "@/lib/timezone"
import { bloqueoCajaCerrada } from "@/lib/caja/sesion-abierta"

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/

// Generar token público único
function generatePublicToken(): string {
  return randomBytes(16).toString("hex")
}

const fotoSchema = z.object({
  data: z.string(),
  mime: z.string(),
  descripcion: z.string().optional(),
  tipo: z.string().default("INGRESO"),
})

const ordenSchema = z.object({
  clienteId: z.string().min(1, "El cliente es requerido"),
  dispositivo: z.string().min(1, "El dispositivo es requerido"),
  tipoDispositivo: z.string().min(1, "El tipo de dispositivo es requerido"),
  marca: z.string().optional(),
  color: z.string().optional(),
  imei: z.string().optional(),
  problemaReportado: z.string().min(1, "El problema es requerido"),
  accesorios: z.string().optional(),
  codigoAccesoDispositivo: z.string().optional(),
  presupuesto: z.number().optional(),
  trabajoARealizar: z.string().trim().max(200).optional(),
  fechaPrometida: z.string().optional(),
  observaciones: z.string().optional(),
  notasInternas: z.string().optional(),
  fotos: z.array(fotoSchema).optional(),
  // Nuevos campos para presupuesto aceptado
  presupuestoAceptado: z.boolean().optional(),
  sena: z.number().optional(),
  metodoPagoSena: z.string().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  sectorId: z.string().optional(),
  telefonoContacto: z.string().optional(),
  tecnicoId: z.string().optional(),
  // Origen: turno previo (visita on-site agendada). Si viene, al crear la orden
  // se vincula y el turno pasa a estado 'orden_generada' (trigger SQL).
  fromTurnoId: z.string().optional(),
  recibidoPorId: z.string().nullable().optional(),
  // Estado físico en la recepción: pins de daño, o la confirmación de "sin daños visibles".
  danos: z.array(danoInputSchema).max(MAX_DANOS_POR_ORDEN, `Máximo ${MAX_DANOS_POR_ORDEN} daños por orden`).optional(),
  recepcionSinDanos: z.boolean().optional(),
  // Checklist de ingreso y firma, en el mismo pedido que crea la orden: una
  // orden cargada sin conexión no tiene id para mandarlos después.
  checklist: checklistRecepcionSchema.optional(),
  // Una clave por envío. Los reintentos de la cola offline la repiten y reciben
  // la orden ya creada en vez de crear otra (ver lib/idempotencia-alta.ts).
  idempotencyKey: z.string().max(100).nullable().optional(),
})

export async function GET(request: Request) {
  try {
    const { error, session, organizationId, userId, role } = await requireAuth()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const estado = searchParams.get("estado") || ""
    const tecnicoId = searchParams.get("tecnicoId") || ""
    const clienteId = searchParams.get("clienteId") || ""
    const vehiculoId = searchParams.get("vehiculoId") || ""
    const search = searchParams.get("search") || ""
    // Teléfono del cliente: un TECNICO no lo recibe si la organización apagó el permiso (416).
    const verTelefono = await puedeVerTelefonoClientes(role, organizationId!)

    // Filtros adicionales
    const tipoDispositivo = searchParams.get("tipoDispositivo") || ""
    const marca = searchParams.get("marca") || ""
    const estadoCobro = searchParams.get("estadoCobro") || ""
    const conPresupuesto = searchParams.get("conPresupuesto") || ""
    const conSena = searchParams.get("conSena") || ""
    const sinTecnico = searchParams.get("sinTecnico") || ""
    const vencimiento = searchParams.get("vencimiento") || "" // "vencidas" | "venceHoy"
    // Grupos que usa el dashboard: "Órdenes pendientes" (en curso) y "Cobros pendientes".
    const activas = searchParams.get("activas") === "true"
    const cobroPendiente = searchParams.get("cobroPendiente") === "true"

    // Paginación
    const page = parseInt(searchParams.get("page") || "1")
    const limit = Math.min(parseInt(searchParams.get("limit") || "20"), 100) // Max 100
    const offset = (page - 1) * limit

    // Fechas
    const fechaDesde = searchParams.get("fechaDesde") || ""
    const fechaHasta = searchParams.get("fechaHasta") || ""
    const fechaPrometidaDesde = searchParams.get("fechaPrometidaDesde") || ""
    const fechaPrometidaHasta = searchParams.get("fechaPrometidaHasta") || ""
    const fechaEntregaDesde = searchParams.get("fechaEntregaDesde") || ""
    const fechaEntregaHasta = searchParams.get("fechaEntregaHasta") || ""

    // Sorting (whitelist de columnas permitidas)
    const allowedSortColumns: Record<string, string> = {
      fechaIngreso: "fecha_ingreso",
      fecha_ingreso: "fecha_ingreso",
      fechaPrometida: "fecha_prometida",
      fecha_prometida: "fecha_prometida",
      numeroOrden: "numero_orden",
      numero_orden: "numero_orden",
      estado: "estado",
      dispositivo: "dispositivo",
      presupuesto: "presupuesto",
    }
    const rawSortBy = searchParams.get("sortBy") || "fecha_ingreso"
    const sortBy = allowedSortColumns[rawSortBy] || "fecha_ingreso"
    const sortOrder = searchParams.get("sortOrder") === "asc" ? true : false

    let query = supabaseAdmin
      .from("ordenes_servicio")
      .select(`
        *,
        clientes (*),
        users:tecnico_id (
          id,
          nombre
        ),
        ${NOTAS_CREDITO_APLICADO_EMBED}
      `, { count: "exact" })
      .eq("organization_id", organizationId!)
      .order(sortBy, { ascending: sortOrder })

    // Every `or` condition of the list goes into ONE combined expression at the end
    // (combinarOr): repeated `.or()` calls would rely on PostgREST ANDing the repeated
    // `or` params.
    const filtrosOr: string[] = []

    // A technician sees the orders assigned to him, from any branch (BM-6). With the
    // opt-in permission `tecnicos_toman_ordenes` he also sees the unassigned ones that
    // his branch handles (so he can take them). Fail-closed: an unreadable flag, no
    // branch, or an id that cannot be spliced into the filter leaves only the orders
    // assigned to him. The branch filter below does not apply to a technician: that
    // limit already sits inside his own filter.
    let puedeTomarSinAsignar = false
    if (role === "TECNICO") {
      const filtroTecnico = filtroListaTecnico(
        userId!,
        session!.user.sucursalId ?? null,
        await resolveTecnicosTomanOrdenes(organizationId!),
      )
      if (filtroTecnico) {
        puedeTomarSinAsignar = true
        filtrosOr.push(filtroTecnico)
      } else {
        query = query.eq("tecnico_id", userId!)
      }
    } else {
      // Filtro por sucursal (ADMIN ve según cookie; otros roles su sucursal fija)
      const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })
      if (!filtro.verTodas && filtro.sucursalId) {
        query = query.eq("sucursal_id", filtro.sucursalId)
      }
    }

    if (estado) {
      query = query.eq("estado", estado)
    }

    if (tecnicoId) {
      query = query.eq("tecnico_id", tecnicoId)
    }

    if (vehiculoId) query = query.eq("vehiculo_id", vehiculoId)
    if (clienteId) {
      query = query.eq("cliente_id", clienteId)
    }

    // Los filtros de fecha y de vencimiento son días calendario de la ORGANIZACIÓN:
    // `${fecha}T00:00:00` sin offset es medianoche UTC, y en UTC-3 dejaba afuera (o
    // metía en el día siguiente) lo ingresado/entregado entre las 21 y las 24 h.
    // La zona se lee solo si algún filtro la necesita.
    const usaDiaDeLaOrg =
      !!(fechaDesde || fechaHasta || fechaPrometidaDesde || fechaPrometidaHasta || fechaEntregaDesde || fechaEntregaHasta) ||
      vencimiento === "vencidas" || vencimiento === "venceHoy"
    let tz = DEFAULT_TIMEZONE
    if (usaDiaDeLaOrg) {
      const { data: orgTz } = await supabaseAdmin
        .from("organizations")
        .select("zona_horaria")
        .eq("id", organizationId!)
        .single()
      tz = orgTz?.zona_horaria || DEFAULT_TIMEZONE
    }
    // Una fecha que no es YYYY-MM-DD se ignora (antes PostgREST la rechazaba con un 500).
    const inicioDelDia = (fecha: string) => (FECHA_RE.test(fecha) ? dayRangeUtc(fecha, tz).desde : null)
    const finDelDia = (fecha: string) => (FECHA_RE.test(fecha) ? dayRangeUtc(fecha, tz).hasta : null)

    const ingresoDesde = inicioDelDia(fechaDesde)
    if (ingresoDesde) query = query.gte("fecha_ingreso", ingresoDesde)
    const ingresoHasta = finDelDia(fechaHasta)
    if (ingresoHasta) query = query.lte("fecha_ingreso", ingresoHasta)

    const prometidaDesde = inicioDelDia(fechaPrometidaDesde)
    if (prometidaDesde) query = query.gte("fecha_prometida", prometidaDesde)
    const prometidaHasta = finDelDia(fechaPrometidaHasta)
    if (prometidaHasta) query = query.lte("fecha_prometida", prometidaHasta)

    const entregaDesde = inicioDelDia(fechaEntregaDesde)
    if (entregaDesde) query = query.gte("fecha_entrega", entregaDesde)
    const entregaHasta = finDelDia(fechaEntregaHasta)
    if (entregaHasta) query = query.lte("fecha_entrega", entregaHasta)

    if (tipoDispositivo) {
      query = query.eq("tipo_dispositivo", tipoDispositivo)
    }

    if (marca) {
      query = query.ilike("marca", `%${marca}%`)
    }

    if (estadoCobro) {
      query = query.eq("estado_cobro", estadoCobro)
    }

    if (conPresupuesto === "si") {
      query = query.not("presupuesto", "is", null).gt("presupuesto", 0)
    } else if (conPresupuesto === "no") {
      filtrosOr.push("presupuesto.is.null,presupuesto.eq.0")
    }

    if (conSena === "si") {
      query = query.gt("sena", 0)
    } else if (conSena === "no") {
      filtrosOr.push("sena.is.null,sena.eq.0")
    }

    if (activas) {
      query = query.in("estado", [...ESTADOS_ACTIVOS])
    }

    // Misma definición que la tarjeta del dashboard (lib/dashboard/datos.ts).
    // Una orden con el saldo ya cargado a cuenta corriente sigue entrando acá
    // (la tarjeta también la cuenta) y en la fila se ve "En cuenta corriente",
    // no "Debe". Sacarla del filtro paginado pediría un anti-join contra
    // cuenta_corriente que PostgREST no expresa sin una vista o RPC.
    if (cobroPendiente) {
      query = query
        .in("estado_cobro", [...COBRO_PENDIENTE_ESTADOS_COBRO])
        .in("estado", [...COBRO_PENDIENTE_ESTADOS_ORDEN])
        .gt("costo_final", 0)
    }

    if (sinTecnico === "true") {
      query = query.is("tecnico_id", null)
    }

    // Misma regla que las etiquetas de la lista (lib/ordenes/vencimiento.ts): una
    // orden vence cuando termina el día prometido en la zona de la organización,
    // no a la hora en que quedó guardada la fecha (9:00 de Argentina).
    if (vencimiento === "vencidas") {
      const { desde } = limitesHoyUtc(tz)
      query = query.lt("fecha_prometida", desde)
        .not("estado", "in", ESTADOS_SIN_VENCIMIENTO_IN)
    } else if (vencimiento === "venceHoy") {
      const { desde, hasta } = limitesHoyUtc(tz)
      query = query.gte("fecha_prometida", desde).lte("fecha_prometida", hasta)
        .not("estado", "in", ESTADOS_SIN_VENCIMIENTO_IN)
    }

    if (search) {
      // The term goes into two filter strings (clients here, orders below). It is sanitized once:
      // a comma or a parenthesis would make the client lookup a syntax error (400) and silently
      // drop the client-name matches, and in the orders filter it could close the group around the
      // branch scope and add a clause next to it.
      const termino = terminoDeBusquedaSeguro(search)

      // Primero buscar IDs de clientes que coincidan con la búsqueda
      const { data: clientesMatch } = await supabaseAdmin
        .from("clientes")
        .select("id")
        .eq("organization_id", organizationId!)
        // Quien no ve teléfonos no busca por teléfono: probar dígitos lo iría revelando.
        .or(verTelefono ? `nombre.ilike.%${termino}%,telefono.ilike.%${termino}%` : `nombre.ilike.%${termino}%`)
        .order("id", { ascending: false })
        .limit(MAX_CLIENTES_EN_BUSQUEDA)

      const clienteIds = clientesMatch?.map(c => c.id) || []

      // Construir filtros de búsqueda (sin ::text que no es válido en PostgREST).
      const filters = [
        `dispositivo.ilike.%${termino}%`,
        `codigo_orden.ilike.%${termino}%`,
        `marca.ilike.%${termino}%`,
        `imei.ilike.%${termino}%`,
      ]

      // Si el search es numérico y entra en rango INT32, buscar por numero_orden exacto.
      // Evita errores de PostgREST cuando se buscan IMEIs/seriales largos.
      const searchNum = parseInt(search, 10)
      if (!isNaN(searchNum) && searchNum >= 0 && searchNum <= 2147483647 && /^\d+$/.test(search)) {
        filters.push(`numero_orden.eq.${searchNum}`)
      }

      if (clienteIds.length > 0) {
        filters.push(`cliente_id.in.(${clienteIds.join(",")})`)
      }

      filtrosOr.push(filters.join(","))
    }

    if (filtrosOr.length > 0) {
      query = query.or(combinarOr(...filtrosOr))
    }

    // Aplicar paginación
    query = query.range(offset, offset + limit - 1)

    const { data: ordenes, error: dbError, count } = await query

    if (dbError) {
      throw dbError
    }

    // Transformar datos usando formatOrden unificado. Wrapped on purpose:
    // passing formatOrden bare to .map would feed the array index into its
    // options argument.
    //
    // Hoy este select no trae los embeds repuestos_orden/cotizaciones, así que
    // no hay costo de compra que filtrar — pero dejar los defaults en true hace
    // que la corrección dependa de que nadie agregue un embed. Se resuelven los
    // mismos dos gates que en GET /api/ordenes/[id] y se pasan explícitos.
    const vendedoresHabilitados = role === "VENDEDOR"
      ? await resolveVendedoresHabilitados(organizationId!)
      : false
    const ordenOptions = {
      includeInventarioCost: hasInventarioAccess(role, vendedoresHabilitados),
      includeCotizacionCost: canViewCotizacionCosts(role),
    }
    // Estado de cobro y saldo de cada fila: mismo cálculo que el detalle, con
    // los datos que ya trae la query de la lista (NC embebidas).
    const resumenes = new Map<string, ResumenCobroOrden>(
      (ordenes ?? []).map((o: any) => [o.id, resumenCobroDeFila(o)])
    )
    // Las órdenes con saldo pueden tenerlo cargado en la cuenta corriente del
    // cliente (CARGO con referencia ORDEN). referencia_id es polimórfico y no
    // tiene FK, así que no se puede embeber: una sola lectura para toda la
    // página (nunca una por orden), acotada a la organización.
    const idsConSaldo = [...resumenes].filter(([, r]) => r.saldoPendiente > 0).map(([id]) => id)
    if (idsConSaldo.length > 0) {
      const { data: cargos, error: cargosError } = await supabaseAdmin
        .from("cuenta_corriente")
        .select("referencia_id, monto, revertido_at")
        .eq("organization_id", organizationId!)
        .eq("tipo", "CARGO")
        .eq("referencia_tipo", "ORDEN")
        .in("referencia_id", idsConSaldo)
      if (cargosError) throw cargosError
      const cargosPorOrden = new Map<string, CargoCuentaCorrienteOrden[]>()
      for (const c of cargos ?? []) {
        const lista = cargosPorOrden.get(c.referencia_id) ?? []
        lista.push(c)
        cargosPorOrden.set(c.referencia_id, lista)
      }
      for (const [id, lista] of cargosPorOrden) {
        const resumen = resumenes.get(id)
        if (resumen) resumenes.set(id, aplicarCargosCuentaCorriente(resumen, lista))
      }
    }

    const ordenesFormatted = ordenes?.map((o: any) => {
      const formatted = formatOrden(o, ordenOptions)
      if (!formatted) return formatted
      const conCobro = { ...conTelefonoSegunPermiso(formatted, verTelefono), ...resumenes.get(o.id) }
      // Only a TECNICO gets the hint; the server re-checks everything on take.
      return role === "TECNICO"
        ? { ...conCobro, puedeTomar: puedeTomarSinAsignar && ordenSeTomaPorTecnico(o) }
        : conCobro
    })

    // Retornar con información de paginación y cache headers
    return NextResponse.json({
      data: ordenesFormatted,
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
      telefonoOculto: !verTelefono,
    }, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    })
  } catch (error) {
    console.error("Error fetching ordenes:", error)
    return NextResponse.json(
      { error: "Error al obtener órdenes" },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth()
    if (auth.error) return auth.error

    const body = await request.json()
    // Antes que el límite del plan y que cualquier validación: un reintento de
    // una orden que ya se creó tiene que recibir esa orden, no un rechazo.
    return await conIdempotenciaDeAlta(
      {
        organizationId: auth.organizationId!,
        ambito: "orden",
        idempotencyKey: body?.idempotencyKey,
        resumen: (orden) => ({
          id: orden?.id,
          numeroOrden: orden?.numeroOrden,
          codigoOrden: orden?.codigoOrden,
          estadoFisicoGuardado: orden?.estadoFisicoGuardado,
          checklistGuardado: orden?.checklistGuardado,
        }),
      },
      () => crearOrden(request, auth, body)
    )
  } catch (error) {
    console.error("Error creating orden:", error)
    return NextResponse.json(
      { error: "Error al crear orden" },
      { status: 500 }
    )
  }
}

async function crearOrden(
  request: Request,
  auth: Awaited<ReturnType<typeof requireAuth>>,
  body: unknown
): Promise<Response> {
  try {
    const { session, organizationId, userId, role } = auth

    // Verificar límite de órdenes del plan
    const limitError = await enforcePlanLimit(organizationId!, "ordenes")
    if (limitError) return limitError

    const data = ordenSchema.parse(body)

    // Server-side IMEI validation: only when tipo marks campo imei as validacion "imei"
    if (data.imei && data.imei.trim() && data.tipoDispositivo) {
      const validaImei = await tipoValidaImei(organizationId!, data.tipoDispositivo)
      if (validaImei && !isValidImei(data.imei)) {
        return NextResponse.json(
          { error: "El IMEI debe tener exactamente 15 dígitos" },
          { status: 400 }
        )
      }
    }

    // Cliente y sector tienen que ser de esta organización: el INSERT corre con
    // service_role y la FK sola no lo impide.
    const errorReferencia = await validarClienteYSector(organizationId!, data.clienteId, data.sectorId)
    if (errorReferencia) {
      return NextResponse.json({ error: errorReferencia }, { status: 400 })
    }

    // Estado físico de la recepción: se valida antes de insertar para no quemar un número de orden.
    const danos = data.danos ?? []
    if (danos.length > 0 && data.recepcionSinDanos === true) {
      return NextResponse.json(
        { error: "No podés marcar daños y «Sin daños visibles» a la vez" },
        { status: 400 },
      )
    }
    const validacionDanos = validarDanosParaTipo(danos, data.tipoDispositivo)
    if (!validacionDanos.ok) {
      return NextResponse.json({ error: validacionDanos.error }, { status: 400 })
    }
    const registraEstadoFisico = danos.length > 0 || data.recepcionSinDanos === true
    // select("*"): la columna puede no existir todavía en algunas bases; se lee tolerante.
    const { data: orgDanos } = await supabaseAdmin
      .from("organizations")
      .select("*")
      .eq("id", organizationId!)
      .single()
    const danosObligatorios = (orgDanos as { danos_recepcion_obligatorio?: boolean } | null)?.danos_recepcion_obligatorio === true
    if (danosObligatorios && !registraEstadoFisico) {
      return NextResponse.json(
        { error: "Marcá el estado físico o indicá «Sin daños visibles»" },
        { status: 422 },
      )
    }

    // Si la orden se origina en un turno: validar que pertenece a la org y que
    // todavía no fue vinculado a otra orden.
    let turnoOrigen: { id: string; tecnico_id: string | null } | null = null
    if (data.fromTurnoId) {
      const { data: turnoCheck } = await supabaseAdmin
        .from("turnos")
        .select("id, organization_id, orden_id, tecnico_id")
        .eq("id", data.fromTurnoId)
        .eq("organization_id", organizationId!)
        .maybeSingle()
      if (!turnoCheck) {
        return NextResponse.json({ error: "Turno origen no encontrado" }, { status: 400 })
      }
      if (turnoCheck.orden_id) {
        return NextResponse.json(
          { error: "Turno ya tiene orden generada" },
          { status: 400 },
        )
      }
      turnoOrigen = { id: turnoCheck.id, tecnico_id: turnoCheck.tecnico_id }
    }

    // The concrete write branch, from role/cookie/user. It is resolved before the
    // technician is validated: the branch an order is created in is the one that handles it.
    const sucursalId = await sucursalParaEscritura({
      role,
      organizationId: organizationId!,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    // Exigir caja abierta (migración 450): una seña es plata que entra y la arquea
    // la caja de la sucursal de la orden. Se corta ANTES de crear la orden: después
    // la orden ya existe y la seña se perdería en silencio. Sin seña no se mira.
    if (data.sena && data.sena > 0) {
      const cajaCerrada = await bloqueoCajaCerrada(organizationId!, sucursalId)
      if (cajaCerrada) {
        const cuerpo = await cajaCerrada.json()
        return NextResponse.json(
          cuerpo.code === "CAJA_CERRADA"
            ? { ...cuerpo, error: "La caja está cerrada. Abrila para registrar la seña, o creá la orden sin seña." }
            : cuerpo,
          { status: cajaCerrada.status }
        )
      }
    }

    // Resolver técnico asignado: TECNICO → siempre él mismo; otros roles → optativo desde el form
    let tecnicoAsignadoId: string | null = role === "TECNICO" ? userId! : null
    let tecnicoPorcentajeComision: number | null = null
    let tecnicoCostoHora: number | null = null
    if (role !== "TECNICO" && data.tecnicoId) {
      const { data: tecnicoCheck } = await supabaseAdmin
        .from("users")
        .select("id, rol, sucursal_id, porcentaje_comision, costo_hora")
        .eq("id", data.tecnicoId)
        .eq("organization_id", organizationId!)
        .eq("rol", "TECNICO")
        .is("deleted_at", null)
        .maybeSingle()
      if (!tecnicoCheck) {
        return NextResponse.json({ error: "Técnico inválido" }, { status: 400 })
      }
      if (!tecnicoAsignable(tecnicoCheck, sucursalId, null)) {
        return NextResponse.json({ error: MENSAJE_TECNICO_OTRA_SUCURSAL }, { status: 400 })
      }
      tecnicoAsignadoId = data.tecnicoId
      tecnicoPorcentajeComision = Number(tecnicoCheck.porcentaje_comision ?? 0)
      tecnicoCostoHora = Number(tecnicoCheck.costo_hora ?? 0)
    } else if (role === "TECNICO") {
      // For TECNICO creating their own order, fetch their own snapshot values
      const { data: selfTecnico } = await supabaseAdmin
        .from("users")
        .select("porcentaje_comision, costo_hora")
        .eq("id", userId!)
        .eq("organization_id", organizationId!)
        .maybeSingle()
      if (selfTecnico) {
        tecnicoPorcentajeComision = Number(selfTecnico.porcentaje_comision ?? 0)
        tecnicoCostoHora = Number(selfTecnico.costo_hora ?? 0)
      }
    }

    // Next order number, with the prefix of the device type. It comes after every validation
    // that can reject the request: the RPC increments the counter, so a rejection would burn a number.
    const { codigo: codigoOrden, numero: numeroOrden } = await getNextOrderNumberByType(
      organizationId!,
      data.tipoDispositivo
    )

    // Generar token público para acceso al PDF
    const publicToken = generatePublicToken()

    // Determinar estado inicial y costo final
    const estadoInicial = data.presupuestoAceptado ? "EN_REPARACION" : "RECIBIDO"
    const costoFinal = data.presupuestoAceptado && data.presupuesto ? data.presupuesto : null

    // Resolver quién recibió el equipo (server-authoritative: fallback al usuario de sesión)
    const recibidoPor = await resolveOperador(organizationId!, data.recibidoPorId, userId!)

    const { data: orden, error: dbError } = await supabaseAdmin
      .from("ordenes_servicio")
      .insert({
        numero_orden: numeroOrden,
        sucursal_id: sucursalId,
        codigo_orden: codigoOrden,
        cliente_id: data.clienteId,
        organization_id: organizationId!,
        dispositivo: data.dispositivo,
        tipo_dispositivo: data.tipoDispositivo,
        marca: data.marca || null,
        color: data.color || null,
        imei: data.imei || null,
        problema_reportado: data.problemaReportado,
        accesorios: data.accesorios || null,
        password_dispositivo: data.codigoAccesoDispositivo || null,
        presupuesto: data.presupuesto || null,
        trabajo_a_realizar: data.trabajoARealizar || null,
        fecha_prometida: data.fechaPrometida
          ? new Date(`${data.fechaPrometida}T12:00:00Z`).toISOString()
          : null,
        observaciones: data.observaciones || null,
        notas_internas: data.notasInternas || null,
        public_token: publicToken,
        // Nuevos campos
        estado: estadoInicial,
        costo_final: costoFinal,
        sena: data.sena || 0,
        metodo_pago_sena: data.metodoPagoSena || "EFECTIVO",
        metadata: data.metadata || {},
        sector_id: data.sectorId || null,
        tecnico_id: tecnicoAsignadoId,
        recibido_por: recibidoPor,
        telefono_contacto: data.telefonoContacto || null,
        ...(tecnicoAsignadoId !== null
          ? {
              porcentaje_comision: tecnicoPorcentajeComision,
              costo_hora_snapshot: tecnicoCostoHora,
            }
          : {}),
      })
      .select(`
        *,
        clientes (*)
      `)
      .single()

    if (dbError) {
      // El trigger update_ordenes_count rollbackea el INSERT si se excede el
      // limite del plan (race condition que el pre-check TS no atrapa).
      if (isPlanLimitError(dbError)) {
        return planLimitErrorResponse(dbError)
      }
      throw dbError
    }

    // Estado físico de la recepción: atómico vía RPC, justo después del insert y antes de
    // cualquier efecto secundario (turno, cobros, fotos, eventos, notificaciones).
    let estadoFisicoGuardado = false
    if (registraEstadoFisico) {
      const { error: danosError } = await supabaseAdmin.rpc("registrar_estado_fisico_recepcion", {
        p_orden_id: orden.id,
        p_organization_id: organizationId!,
        p_danos: danos,
        p_sin_danos: data.recepcionSinDanos === true,
        p_user_id: userId!,
      })
      if (danosError) {
        console.error("Error registrando estado físico de recepción:", danosError)
        if (danosObligatorios) {
          // Compensación: se borra la orden (los hijos caen en cascada). Puede dejar un hueco
          // en la numeración, lo cual el spec acepta.
          const { error: compensacionError } = await supabaseAdmin
            .from("ordenes_servicio")
            .delete()
            .eq("id", orden.id)
            .eq("organization_id", organizationId!)
          if (compensacionError) {
            console.error("Error borrando la orden tras fallar el estado físico:", {
              ordenId: orden.id,
              organizationId,
              error: compensacionError,
            })
          }
          const { status, error: mensaje } = mensajeErrorDanos(danosError)
          return NextResponse.json({ error: mensaje }, { status })
        }
      } else {
        estadoFisicoGuardado = true
      }
    }

    // Checklist de ingreso y firma que vinieron con el pedido. Un fallo no
    // deshace la orden: se informa en la respuesta (checklistGuardado) y el
    // formulario lo reintenta por la ruta del checklist.
    let checklistGuardado = false
    if (data.checklist) {
      try {
        const resultado = await guardarChecklistRecepcion(organizationId!, orden.id, data.checklist)
        checklistGuardado = resultado.ok
        if (!resultado.ok) {
          console.error("Error guardando el checklist de ingreso:", { ordenId: orden.id, error: resultado.error })
        }
      } catch (err) {
        console.error("Error guardando el checklist de ingreso:", { ordenId: orden.id, error: err })
      }
    }

    // Atomic claim: update turno.orden_id only if it is still null (TOCTOU-safe)
    if (turnoOrigen) {
      const { data: claimed, error: linkError } = await supabaseAdmin
        .from("turnos")
        .update({ orden_id: orden.id })
        .eq("id", turnoOrigen.id)
        .eq("organization_id", organizationId!)
        .is("orden_id", null)
        .select("id")

      if (linkError) {
        // Real DB error — compensate by deleting the orden (children cascade)
        await supabaseAdmin.from("ordenes_servicio").delete().eq("id", orden.id)
        return NextResponse.json(
          { error: "Error al vincular turno con la orden" },
          { status: 500 },
        )
      }

      if (!claimed || claimed.length === 0) {
        // Concurrent request already claimed this turno — compensate
        await supabaseAdmin.from("ordenes_servicio").delete().eq("id", orden.id)
        return NextResponse.json(
          { error: "El turno ya fue convertido a una orden" },
          { status: 409 },
        )
      }
    }

    // The first real order replaces the onboarding practice. A failure never
    // affects this order: the next real order retries.
    try {
      await deletePracticeData(organizationId!)
    } catch (err) {
      console.error("[practica] automatic deletion failed:", err)
    }

    // Si hay seña, crear cobro_orden y actualizar total_cobrado
    let senaNoRegistrada = false
    if (data.sena && data.sena > 0) {
      const { error: senaError } = await supabaseAdmin.from("cobros_orden").insert({
        orden_id: orden.id,
        organization_id: organizationId!,
        monto: data.sena,
        metodo_pago: data.metodoPagoSena || "EFECTIVO",
        observaciones: "Seña al ingreso del equipo",
        usuario_id: userId!,
      })
      if (senaError) {
        // La orden ya existe y no se deshace. Sin el cobro, la seña quedaría
        // escrita en la orden sin plata en caja: se saca y se avisa.
        console.error("[ordenes] no se pudo registrar la seña:", senaError)
        await supabaseAdmin
          .from("ordenes_servicio")
          .update({ sena: 0 })
          .eq("id", orden.id)
          .eq("organization_id", organizationId!)
        orden.sena = 0
        senaNoRegistrada = true
      } else {
        const { error: recalcError } = await supabaseAdmin.rpc("recalcular_estado_cobro", { p_orden_id: orden.id })
        if (recalcError) console.error("[ordenes] no se pudo recalcular el cobro tras la seña:", recalcError)
      }
    }

    // Subir fotos de ingreso si se proporcionaron
    if (data.fotos && data.fotos.length > 0) {
      for (const foto of data.fotos) {
        try {
          const buffer = base64ToBuffer(foto.data)
          const { url, path } = await uploadOrderPhoto(
            organizationId!,
            orden.id,
            buffer,
            foto.mime
          )

          // Guardar referencia en la base de datos
          const { error: fotoDbError } = await supabaseAdmin.from("fotos_orden").insert({
            orden_id: orden.id,
            url,
            storage_path: path,
            mime: foto.mime,
            size: buffer.length,
            descripcion: foto.descripcion || null,
            tipo: foto.tipo || "INGRESO",
          })
          if (fotoDbError) throw fotoDbError
        } catch (fotoError) {
          console.error("Error uploading photo:", fotoError)
          // Continuar con las demás fotos aunque falle una
        }
      }
    }

    // Registrar en auditoría
    const audit = createAuditLogger(organizationId!, userId!, request)
    await audit.create("ordenes_servicio", orden.id, {
      numero_orden: orden.numero_orden,
      dispositivo: orden.dispositivo,
      cliente_id: orden.cliente_id,
      fotos_ingreso: data.fotos?.length || 0,
    })

    // Evento de creación en el historial de la orden (fire-and-forget: un
    // fallo acá no debe hacer fallar la creación de la orden)
    void (async () => {
      try {
        await supabaseAdmin.from("orden_eventos").insert({
          orden_id: orden.id,
          organization_id: organizationId!,
          tipo: "CAMBIO_ESTADO",
          estado_nuevo: estadoInicial,
          descripcion: "Orden creada",
          created_by: userId,
        })
      } catch (err) {
        console.error("Error inserting orden_evento (creación):", err)
      }
    })()

    // Obtener datos de la organización para el mensaje de WhatsApp y comprobante térmico
    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("nombre, nombre_mostrar, slug, moneda, zona_horaria, logo_url, telefono, direccion, comprobante_terminos")
      .eq("id", organizationId!)
      .single()

    // Transformar para compatibilidad
    const ordenFormatted = {
      ...orden,
      cliente: orden.clientes,
      numeroOrden: orden.numero_orden,
      codigoOrden: orden.codigo_orden,
      clienteId: orden.cliente_id,
      organizationId: orden.organization_id,
      tipoDispositivo: orden.tipo_dispositivo,
      problemaReportado: orden.problema_reportado,
      fechaIngreso: orden.fecha_ingreso,
      fechaPrometida: orden.fecha_prometida,
      costoFinal: orden.costo_final,
      telefonoContacto: orden.telefono_contacto,
      publicToken: orden.public_token,
      organizationName: org?.nombre_mostrar || org?.nombre || null,
      organizationLogoUrl: org?.logo_url ?? null,
      organizationTelefono: org?.telefono ?? null,
      organizationDireccion: org?.direccion ?? null,
      organizationComprobanteTerminos: org?.comprobante_terminos ?? null,
    }

    // Fire-and-forget customer notification on order creation (reuses CAMBIO_ESTADO)
    const clienteOrden = orden.clientes as { id: string; nombre: string; email: string | null; telefono: string | null } | null
    if (clienteOrden) {
      despuesDeResponder(queueNotification({
        organizationId: organizationId!,
        sucursalId: (orden as any).sucursal_id ?? null,
        ordenId: orden.id,
        clienteId: clienteOrden.id,
        tipo: "CAMBIO_ESTADO",
        context: {
          organizationName: org?.nombre_mostrar || org?.nombre || "",
          organizationSlug: (org as any)?.slug,
          moneda: (org as any)?.moneda || "ARS",
          zonaHoraria: (org as any)?.zona_horaria || "America/Argentina/Buenos_Aires",
          cliente: {
            id: clienteOrden.id,
            nombre: clienteOrden.nombre,
            email: clienteOrden.email,
            telefono: clienteOrden.telefono ?? "",
          },
          orden: {
            id: orden.id,
            numeroOrden: orden.numero_orden,
            dispositivo: orden.dispositivo,
            estado: estadoInicial,
            estadoAnterior: undefined,
            publicToken: orden.public_token,
          },
        },
      }).catch((err) => console.error("Error queueing notification (orden creada):", err)))
    }

    // La respuesta trae al cliente completo (puede ser uno que ya existía): mismo permiso que el GET.
    const verTelefono = await puedeVerTelefonoClientes(role, organizationId!)
    return NextResponse.json(
      {
        ...conTelefonoSegunPermiso(ordenFormatted, verTelefono),
        estadoFisicoGuardado,
        senaNoRegistrada,
        ...(data.checklist ? { checklistGuardado } : {}),
        telefonoOculto: !verTelefono,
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
    console.error("Error creating orden:", error)
    return NextResponse.json(
      { error: "Error al crear orden" },
      { status: 500 }
    )
  }
}

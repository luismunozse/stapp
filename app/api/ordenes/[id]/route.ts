import { NextResponse } from "next/server"
import { requireAuth, hasInventarioAccess, resolveVendedoresHabilitados, canViewCotizacionCosts } from "@/lib/auth-utils"
import { ordenSeTomaPorTecnico } from "@/lib/ordenes/tomar"
import { actorDeSesion, cargarOrdenEnAlcance } from "@/lib/ordenes/alcance"
import { MENSAJE_TECNICO_OTRA_SUCURSAL, puedeAsignarTecnicoOrden, sucursalQueAtiende, tecnicoAsignable } from "@/lib/sucursal-ordenes"
import { supabaseAdmin } from "@/lib/supabase"
import { createAuditLogger, diffObjects } from "@/lib/audit"
import { registrarCambioTotal } from "@/lib/ordenes/cambio-total"
import { emitWebhookEvent } from "@/lib/webhooks/dispatcher"
import { queueNotification } from "@/lib/notifications/queue"
import { despuesDeResponder } from "@/lib/despues-de-responder"
import { formatOrden } from "@/lib/db-utils"
import { formatMontoPublico } from "@/lib/monto-publico"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { esTransicionValida, getMensajeTransicionInvalida, validarCamposRequeridos, ESTADO_LABELS, ESTADOS_COSTO_FINAL_BLOQUEADO, ESTADOS_MONTO_CERRADO } from "@/lib/orden-state-machine"
import type { EstadoOrden } from "@/types"
import { z } from "zod"
import { rejectIfPractica } from "@/lib/onboarding/practica"
import { MENSAJE_ORDEN_CON_DEPENDENCIAS, motivoNoEliminable, RELACIONES_BLOQUEO_ORDEN } from "@/lib/ordenes/bloqueos"
import { leerConfigGarantias } from "@/lib/garantias/config-org"
import { tipoValidaImei } from "@/lib/tipos-dispositivo-config"
import { isValidImei } from "@/lib/imei"
import { pendienteOrden, aplicadoNotasCreditoDeOrden, NOTAS_CREDITO_APLICADO_EMBED } from "@/lib/ordenes/pendiente"

// Estados que solo se alcanzan por POST /api/ordenes/[id]/entregar. Ese endpoint,
// además de cambiar el estado, registra la fecha de entrega, las firmas, el cargo
// del saldo pendiente a cuenta corriente y el consumo de las reservas de stock.
// Estados en los que el monto que se cobra es costo_final (misma lista que
// ESTADOS_COSTO_FINAL de lib/servicios/sincronizar-costo-final.ts).
const ESTADOS_QUE_FIJAN_COSTO_FINAL: string[] = ["APROBADO", "EN_REPARACION", "ESPERANDO_REPUESTO", "REPARADO"]

const ESTADOS_SOLO_VIA_ENTREGA = new Set([
  "ENTREGADO",
  "ENTREGADO_SIN_REPARACION",
  "ENTREGADO_SIN_COBRO",
])

const updateOrdenSchema = z.object({
  estado: z
    .enum([
      "RECIBIDO",
      "EN_DIAGNOSTICO",
      "PRESUPUESTADO",
      "APROBADO",
      "EN_REPARACION",
      "ESPERANDO_REPUESTO",
      "REPARADO",
      "ENTREGADO",
      "ENTREGADO_SIN_REPARACION",
      "ENTREGADO_SIN_COBRO",
      "CANCELADO",
      "SIN_REPARACION",
      "SIN_FALLA_DETECTADA",
    ])
    .optional(),
  tecnicoId: z.string().optional().nullable(),
  presupuesto: z.number().min(0, "El presupuesto no puede ser negativo").optional().nullable(),
  trabajoARealizar: z.string().trim().max(200).optional().nullable(),
  costoFinal: z.number().min(0, "El costo final no puede ser negativo").optional().nullable(),
  fechaPrometida: z.string().optional().nullable(),
  observaciones: z.string().optional().nullable(),
  notasInternas: z.string().optional().nullable(),
  diagnostico: z.string().optional().nullable(),
  problemaReportado: z.string().min(1, "El problema reportado no puede estar vacío").optional(),
  telefonoContacto: z.string().optional().nullable(),
  // Datos del equipo (diálogo "Editar equipo"). El tipo no se edita: define el
  // prefijo del código de la orden y qué campos extra existen.
  dispositivo: z.string().trim().min(1, "El modelo / dispositivo no puede estar vacío").optional(),
  marca: z.string().optional().nullable(),
  color: z.string().optional().nullable(),
  imei: z.string().optional().nullable(),
  codigoAccesoDispositivo: z.string().optional().nullable(),
  accesorios: z.string().optional().nullable(),
  metadata: z.record(z.string(), z.any()).optional().nullable(),
  porcentajeComision: z.number().min(0).max(100).optional().nullable(),
  horasTrabajadas: z.number().min(0).optional().nullable(),
})

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, session, organizationId, role } = autenticado
    if (error) return error

    const { id } = await params

    // Within the caller's scope: an order of another branch is "not found", the same answer a
    // missing id gets, before anything else is read. A TECNICO opens only his own orders, plus
    // (opt-in `tecnicos_toman_ordenes`) the unassigned ones of his branch so he can take them;
    // a colleague's order stays 403.
    const cargada = await cargarOrdenEnAlcance(id, actorDeSesion(autenticado), "leer", {
      select: `
        *,
        clientes (*),
        users:tecnico_id (
          id,
          nombre,
          email
        ),
        recibido:recibido_por (
          id,
          nombre
        ),
        repuestos_orden (
          *,
          inventario (*)
        ),
        servicios_orden (*),
        ${NOTAS_CREDITO_APLICADO_EMBED},
        cotizaciones!cotizaciones_orden_id_fkey (
          id,
          numero_cotizacion,
          estado,
          total,
          deleted_at,
          reemplazada_por,
          convertida_a_orden_id,
          items_cotizacion (
            id,
            descripcion,
            cantidad,
            precio_unitario,
            subtotal,
            costo_unitario,
            moneda_origen,
            tipo_cambio,
            inventario_id,
            inventario:inventario_id ( precio_compra, moneda )
          )
        ),
        garantias (
          id,
          dias_validez,
          fecha_vencimiento,
          estado
        ),
        facturas (
          id,
          estado_pago
        ),
        organizations:organization_id (
          nombre,
          nombre_mostrar,
          logo_url,
          telefono,
          direccion,
          comprobante_terminos,
          moneda,
          zona_horaria,
          garantia_dias_default
        ),
        recepciones:recepcion_id (
          codigo
        )
      `,
    })
    if ("error" in cargada) return cargada.error
    const { orden, permisos } = cargada
    const puedeTomar = permisos.tomar && ordenSeTomaPorTecnico(orden)

    // Último cambio de estado para derivar estadoAnterior (plantillas WhatsApp
    // como "seguimiento_presupuesto_rechazado" lo necesitan).
    const { data: ultimoEventoEstado } = await supabaseAdmin
      .from("orden_eventos")
      .select("estado_anterior, estado_nuevo, created_at")
      .eq("orden_id", id)
      .in("tipo", ["CAMBIO_ESTADO", "PRESUPUESTO_APROBADO"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    // The repuestos_orden/cotizaciones embeds carry a live inventario join
    // (repuestos_orden -> inventario, items_cotizacion -> inventario) with
    // its purchase cost (precio_compra). That is inventario cost data, not
    // orden pricing (orden.costoFinal/orden.presupuesto stay visible to
    // everyone), so it follows the two independent cost gates:
    //  - inventario purchase cost -> hasInventarioAccess (ADMIN always,
    //    VENDEDOR only if the org opted in, TECNICO never)
    //  - cotización item cost -> canViewCotizacionCosts (ADMIN only,
    //    uniformly — VENDEDOR included, since they have no cotizaciones nav
    //    access today; that loss is deliberate, not an oversight)
    //
    // Both gates have to reach formatOrden itself, not just its output: the
    // frozen cost copy (repuesto.precioUnitario) and the cotización cost
    // aggregate (costoRepuestosCotizaciones) are produced inside it.
    const vendedoresHabilitados = role === "VENDEDOR"
      ? await resolveVendedoresHabilitados(organizationId!)
      : false
    const canViewInventarioCost = hasInventarioAccess(role, vendedoresHabilitados)
    const canViewCotizacionCost = canViewCotizacionCosts(role)

    const formatted = formatOrden(orden, {
      includeInventarioCost: canViewInventarioCost,
      includeCotizacionCost: canViewCotizacionCost,
    })

    // formatOrden only returns null for a falsy orden, already handled above;
    // the guard is here so the gating below type-checks under `strict`.
    if (!formatted) {
      return NextResponse.json({ error: "Orden no encontrada" }, { status: 404 })
    }

    if (!canViewInventarioCost && Array.isArray(formatted.repuestos)) {
      formatted.repuestos = formatted.repuestos.map((r: any) =>
        r?.inventario ? { ...r, inventario: { ...r.inventario, precioCompra: null } } : r
      )
    }
    if (!canViewCotizacionCost && Array.isArray(formatted.cotizaciones)) {
      formatted.cotizaciones = formatted.cotizaciones.map((c: any) => ({
        ...c,
        items_cotizacion: Array.isArray(c.items_cotizacion)
          ? c.items_cotizacion.map((it: any) =>
              // costo_unitario es el costo que se cargó en la cotización: mismo permiso.
              ({ ...(it?.inventario ? { ...it, inventario: { ...it.inventario, precio_compra: null } } : it), costo_unitario: null })
            )
          : c.items_cotizacion,
      }))
    }

    // Teléfono del cliente: un TECNICO no lo recibe si la organización apagó el permiso (416).
    // Exclusiones por defecto (444): leídas aparte con select("*") para que la
    // ficha no dependa de que la migración haya corrido.
    const [verTelefono, configGarantias] = await Promise.all([
      puedeVerTelefonoClientes(role, organizationId!),
      leerConfigGarantias(organizationId!),
    ])

    const org = (orden as any).organizations
    return NextResponse.json({
      ...conTelefonoSegunPermiso(formatted, verTelefono),
      telefonoOculto: !verTelefono,
      organizationName: org?.nombre_mostrar || org?.nombre || null,
      organizationLogoUrl: org?.logo_url || null,
      organizationTelefono: org?.telefono || null,
      organizationDireccion: org?.direccion || null,
      organizationComprobanteTerminos: org?.comprobante_terminos || null,
      organizationMoneda: org?.moneda || null,
      organizationZonaHoraria: org?.zona_horaria || null,
      organizationGarantiaDiasDefault: org?.garantia_dias_default ?? null,
      organizationGarantiaExclusionesDefault: configGarantias.exclusionesDefault,
      // Condiciones de garantía del presupuesto del que nació la orden: el
      // diálogo de entrega las precarga en vez del valor por defecto de la org.
      garantiaPresupuestoDias: (orden as any).garantia_presupuesto_dias ?? null,
      garantiaPresupuestoAlcance: (orden as any).garantia_presupuesto_alcance ?? null,
      // The branch that works the order: the screen lists that branch's technicians.
      sucursalAtiendeId: sucursalQueAtiende(orden),
      // The picker lists that branch's technicians, so only an ADMIN or someone of that branch
      // (as just re-read for this request) can make a choice the server will accept. A
      // technician does not reassign.
      puedeAsignarTecnico: puedeAsignarTecnicoOrden(role, session!.user.sucursalId, orden),
      estadoAnterior: ultimoEventoEstado?.estado_anterior ?? null,
      // Desde cuándo está en este estado. null si no quedó registrado.
      estadoDesde:
        ultimoEventoEstado && ultimoEventoEstado.estado_nuevo === orden.estado ? ultimoEventoEstado.created_at : null,
      ...(role === "TECNICO" ? { puedeTomar } : {}),
    }, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    })
  } catch (error) {
    console.error("Error fetching orden:", error)
    return NextResponse.json(
      { error: "Error al obtener orden" },
      { status: 500 }
    )
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, session, organizationId, userId, role } = autenticado
    if (error) return error

    const { id } = await params
    const body = await request.json()
    const data = updateOrdenSchema.parse(body)

    // Obtener orden actual, dentro del alcance de quien llama: una orden de otra sucursal es
    // "no encontrada" (la misma respuesta que un id inexistente), y los técnicos solo
    // actualizan sus órdenes asignadas (403 si no).
    const cargada = await cargarOrdenEnAlcance(id, actorDeSesion(autenticado), "editar", {
      select: `
        *,
        clientes (*),
        ${NOTAS_CREDITO_APLICADO_EMBED},
        organizations (id, nombre, nombre_mostrar, slug, moneda, zona_horaria)
      `,
    })
    if ("error" in cargada) return cargada.error
    const { orden } = cargada

    // After the scope check, so a practice order of another branch is "not found" too.
    const practica = await rejectIfPractica(id, organizationId!)
    if (practica) return practica

    // The commission rate and the worked hours are managed from the ADMIN card of the order
    // screen; assigning the technician follows the rule GET reports as `puedeAsignarTecnico`.
    // Sending the technician the order already has is not an assignment.
    if (role !== "ADMIN" && (data.porcentajeComision !== undefined || data.horasTrabajadas !== undefined)) {
      return NextResponse.json(
        { error: "Solo un administrador puede modificar el porcentaje de comisión y las horas trabajadas" },
        { status: 403 }
      )
    }
    const cambiaTecnico = data.tecnicoId !== undefined && (data.tecnicoId ?? null) !== (orden.tecnico_id ?? null)
    if (cambiaTecnico && !puedeAsignarTecnicoOrden(role, session?.user.sucursalId, orden)) {
      return NextResponse.json(
        { error: "No tenés permiso para asignar el técnico de esta orden" },
        { status: 403 }
      )
    }

    // Same rule as the create: only types whose serial field is an IMEI validate it.
    const imeiNuevo = data.imei?.trim()
    if (imeiNuevo && imeiNuevo !== (orden.imei ?? "") && (await tipoValidaImei(organizationId!, orden.tipo_dispositivo))) {
      if (!isValidImei(imeiNuevo)) {
        return NextResponse.json({ error: "El IMEI debe tener exactamente 15 dígitos" }, { status: 400 })
      }
    }

    // Validar transición de estado (state machine)
    if (data.estado && data.estado !== orden.estado) {
      if (!esTransicionValida(orden.estado, data.estado)) {
        return NextResponse.json(
          { error: getMensajeTransicionInvalida(orden.estado, data.estado) },
          { status: 400 }
        )
      }

      // Los estados de entrega no se pueden setear por acá: este endpoint solo
      // cambia el estado, sin registrar fecha de entrega, firmas, cargo a cuenta
      // corriente ni consumo de reservas. Las órdenes que entraban por este
      // camino quedaban entregadas con el saldo del cliente fuera del ledger.
      if (ESTADOS_SOLO_VIA_ENTREGA.has(data.estado)) {
        return NextResponse.json(
          {
            error: `Para marcar la orden como "${ESTADO_LABELS[data.estado]}" hay que usar el flujo de entrega, que registra la fecha, las firmas y el saldo pendiente.`,
          },
          { status: 400 }
        )
      }

      // Validar campos requeridos para el nuevo estado
      // Considerar los datos que se envían en esta misma request
      const ordenConDatosNuevos = {
        ...orden,
        ...(data.presupuesto !== undefined ? { presupuesto: data.presupuesto } : {}),
        ...(data.costoFinal !== undefined ? { costo_final: data.costoFinal } : {}),
        ...(data.tecnicoId !== undefined ? { tecnico_id: data.tecnicoId } : {}),
        ...(data.diagnostico !== undefined ? { diagnostico: data.diagnostico } : {}),
      }
      const errorCampos = validarCamposRequeridos(data.estado, ordenConDatosNuevos)
      if (errorCampos) {
        return NextResponse.json({ error: errorCampos }, { status: 400 })
      }
    }

    // Validar que el técnico exista y tenga rol TECNICO
    let porcentajeComisionFromTecnico: number | null = null
    let costoHoraFromTecnico: number = 0
    if (data.tecnicoId) {
      const { data: tecnico } = await supabaseAdmin
        .from("users")
        .select("id, rol, sucursal_id, porcentaje_comision, costo_hora")
        .eq("id", data.tecnicoId)
        .eq("organization_id", organizationId!)
        .is("deleted_at", null)
        .single()

      if (!tecnico) {
        return NextResponse.json({ error: "El técnico seleccionado no existe" }, { status: 400 })
      }
      if (tecnico.rol !== "TECNICO" && tecnico.rol !== "ADMIN") {
        return NextResponse.json({ error: "El usuario seleccionado no tiene rol de técnico" }, { status: 400 })
      }
      // Only the branch that handles the order assigns its technicians; the one already
      // assigned stays valid even if it is from another branch (legacy), so editing any
      // other field of such an order keeps working.
      if (!tecnicoAsignable(tecnico, sucursalQueAtiende(orden), orden.tecnico_id ?? null)) {
        return NextResponse.json({ error: MENSAJE_TECNICO_OTRA_SUCURSAL }, { status: 400 })
      }
      porcentajeComisionFromTecnico = Number(tecnico.porcentaje_comision ?? 0)
      costoHoraFromTecnico = Number(tecnico.costo_hora ?? 0)
    }

    // Preparar datos para update
    const updateData: Record<string, any> = {}

    if (data.estado !== undefined) updateData.estado = data.estado
    if (data.tecnicoId !== undefined) {
      updateData.tecnico_id = data.tecnicoId
      // Snapshots only when the technician actually changes: re-sending the current one must
      // not overwrite a rate that was already settled (or paid) with the user's current one.
      if (cambiaTecnico) {
        // Al (re)asignar técnico, copiar su % por defecto si no vino explícito
        if (data.tecnicoId && data.porcentajeComision === undefined) {
          updateData.porcentaje_comision = porcentajeComisionFromTecnico
        }
        // Al desasignar, limpiar snapshot
        if (!data.tecnicoId && data.porcentajeComision === undefined) {
          updateData.porcentaje_comision = null
        }
        // Snapshot labor rate on assign; clear on de-assign
        if (data.tecnicoId) {
          updateData.costo_hora_snapshot = costoHoraFromTecnico
        } else {
          updateData.costo_hora_snapshot = null
        }
      }
    }
    if (data.porcentajeComision !== undefined) updateData.porcentaje_comision = data.porcentajeComision
    if (data.presupuesto !== undefined) updateData.presupuesto = data.presupuesto
    if (data.trabajoARealizar !== undefined) updateData.trabajo_a_realizar = data.trabajoARealizar || null
    // Reenviar el costo final que la orden ya tiene no es un cambio: no se valida
    // ni se escribe (un formulario que manda todos los campos no debe chocar con
    // el bloqueo de estados cerrados de abajo).
    const costoFinalActual = orden.costo_final == null ? null : Number(orden.costo_final)
    const cambiaCostoFinal = data.costoFinal !== undefined && (data.costoFinal ?? null) !== costoFinalActual

    // En una orden entregada o cancelada el monto está cerrado: el saldo ya se
    // cargó a cuenta corriente y la comisión se calculó sobre él. Cambiarlo acá
    // los desalinea sin asiento. Se mira el estado resultante para no trabar la
    // reactivación de una cancelada (CANCELADO -> RECIBIDO) en el mismo pedido.
    const estadoResultante = (data.estado ?? orden.estado) as EstadoOrden
    if (
      cambiaCostoFinal &&
      ESTADOS_MONTO_CERRADO.includes(orden.estado) &&
      ESTADOS_MONTO_CERRADO.includes(estadoResultante)
    ) {
      return NextResponse.json(
        {
          error: `No se puede cambiar el costo final de una orden en estado "${ESTADO_LABELS[orden.estado as keyof typeof ESTADO_LABELS] ?? orden.estado}". Para corregir lo cobrado hay que usar una nota de crédito o una devolución.`,
        },
        { status: 409 }
      )
    }

    if (cambiaCostoFinal && data.costoFinal !== undefined) {
      // costo_final es la base de la comisión del técnico (migración 119) y del
      // saldo que se carga a cuenta corriente al entregar. Las columnas DECIMAL
      // llegan como string desde supabase-js, así que se coercionan con Number()
      // antes de comparar.
      const totalCobradoActual = Number(orden.total_cobrado ?? 0)
      const descuentoCobroActual = Number(orden.descuento_cobro ?? 0)
      const nuevoCostoFinal = data.costoFinal === null ? 0 : data.costoFinal

      // Lo que bajaron la deuda las notas de crédito activas también "cubre"
      // el costo: bajarlo por debajo dejaría el pendiente en negativo.
      if (pendienteOrden({
        costoFinal: nuevoCostoFinal,
        descuentoCobro: descuentoCobroActual,
        totalCobrado: totalCobradoActual,
        aplicadoNotasCredito: aplicadoNotasCreditoDeOrden(orden),
      }) < 0) {
        return NextResponse.json(
          {
            error: `No se puede bajar el costo final por debajo de lo ya cobrado (${formatMontoPublico(totalCobradoActual, (orden.organizations as any)?.moneda)}). Para devolver dinero al cliente hay que registrar una devolución, no editar el costo final.`,
          },
          { status: 400 }
        )
      }

      if (nuevoCostoFinal === 0 && ESTADOS_COSTO_FINAL_BLOQUEADO.includes(orden.estado)) {
        return NextResponse.json(
          {
            error: `No se puede dejar el costo final vacío en una orden en estado "${ESTADO_LABELS[orden.estado as keyof typeof ESTADO_LABELS] ?? orden.estado}". Si hace falta corregir el precio, hay que cargar un valor mayor a cero.`,
          },
          { status: 400 }
        )
      }

      updateData.costo_final = data.costoFinal
    }
    if (data.observaciones !== undefined) updateData.observaciones = data.observaciones
    if (data.notasInternas !== undefined) updateData.notas_internas = data.notasInternas
    if (data.diagnostico !== undefined) updateData.diagnostico = data.diagnostico
    if (data.problemaReportado !== undefined) updateData.problema_reportado = data.problemaReportado
    // Quien no ve el teléfono tampoco lo pisa: el formulario le llega sin el dato, y guardarlo
    // vacío borraría el que cargó el mostrador.
    const verTelefono = await puedeVerTelefonoClientes(role, organizationId!)
    if (data.telefonoContacto !== undefined && verTelefono) updateData.telefono_contacto = data.telefonoContacto?.trim() || null
    // Datos del equipo: un texto vacío se guarda como null, igual que en el alta.
    if (data.dispositivo !== undefined) updateData.dispositivo = data.dispositivo
    if (data.marca !== undefined) updateData.marca = data.marca?.trim() || null
    if (data.color !== undefined) updateData.color = data.color?.trim() || null
    if (data.imei !== undefined) updateData.imei = imeiNuevo || null
    if (data.codigoAccesoDispositivo !== undefined) updateData.password_dispositivo = data.codigoAccesoDispositivo || null
    if (data.accesorios !== undefined) updateData.accesorios = data.accesorios?.trim() || null
    if (data.metadata !== undefined) updateData.metadata = data.metadata ?? {}
    if (data.horasTrabajadas !== undefined) {
      const h = Number(data.horasTrabajadas)
      updateData.horas_trabajadas = Number.isFinite(h) && h >= 0 ? h : 0
    }

    if (data.fechaPrometida !== undefined) {
      updateData.fecha_prometida = data.fechaPrometida
        ? new Date(`${data.fechaPrometida}T12:00:00Z`).toISOString()
        : null
    }

    // Auto-transicionar a PRESUPUESTADO cuando se define presupuesto en orden no presupuestada
    if (
      data.presupuesto != null &&
      data.presupuesto > 0 &&
      !data.estado &&
      (orden.estado === "RECIBIDO" || orden.estado === "EN_DIAGNOSTICO")
    ) {
      updateData.estado = "PRESUPUESTADO"
    }

    // Al aprobar desde el panel, el presupuesto acordado pasa a ser el costo
    // final (igual que la aprobación del cliente). Sin esto costo_final quedaba
    // null y el monto vivía solo en `presupuesto`, que desde APROBADO ya no es
    // el campo que se cobra.
    if (
      data.estado !== undefined &&
      ESTADOS_QUE_FIJAN_COSTO_FINAL.includes(data.estado) &&
      !ESTADOS_QUE_FIJAN_COSTO_FINAL.includes(orden.estado) &&
      orden.costo_final == null &&
      updateData.costo_final === undefined
    ) {
      const presupuestoVigente = Number(updateData.presupuesto ?? orden.presupuesto ?? 0)
      if (presupuestoVigente > 0) updateData.costo_final = presupuestoVigente
    }

    // Setear fecha_completado la primera vez que llega a REPARADO o ENTREGADO
    if ((data.estado === "REPARADO" || data.estado === "ENTREGADO" || data.estado === "ENTREGADO_SIN_REPARACION" || data.estado === "ENTREGADO_SIN_COBRO") && !orden.fecha_completado) {
      updateData.fecha_completado = new Date().toISOString()
    }

    // Reactivar una cancelada (CANCELADO -> RECIBIDO): al cancelar se liberó la
    // reserva de sus repuestos, así que hay que volver a tomarla. Sin esto la
    // orden seguía con repuestos sin reserva y, al entregarla, el consumo bajaba
    // la reserva de OTRA orden (auditoría 2026-12-09, 3.1). La RPC bloquea la
    // orden, reserva todo o nada y cambia el estado en la misma transacción; si
    // falta stock no toca nada y se responde qué falta. El update de abajo
    // vuelve a escribir el mismo estado junto con el resto de los campos.
    if (orden.estado === "CANCELADO" && data.estado && data.estado !== "CANCELADO") {
      const { data: reactivacion, error: reactivarError } = await supabaseAdmin.rpc("reactivar_orden_cancelada", {
        p_orden_id: id,
        p_estado_nuevo: data.estado,
        p_user_id: userId,
      })
      if (reactivarError) throw reactivarError
      const resultado = reactivacion as
        | { success?: boolean; error?: string; code?: string; faltantes?: unknown }
        | null
      if (resultado?.success !== true) {
        const status =
          resultado?.code === "STOCK_INSUFICIENTE" || resultado?.code === "ORDEN_NO_CANCELADA"
            ? 409
            : resultado?.code === "ORDEN_NO_ENCONTRADA"
              ? 404
              : resultado?.error
                ? 400
                : 500
        return NextResponse.json(
          {
            error: resultado?.error ?? "No se pudo reactivar la orden",
            ...(resultado?.code ? { code: resultado.code } : {}),
            ...(resultado?.faltantes ? { faltantes: resultado.faltantes } : {}),
          },
          { status }
        )
      }
    }

    const { data: updatedOrden, error: updateError } = await supabaseAdmin
      .from("ordenes_servicio")
      .update(updateData)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .select(`
        *,
        clientes (*),
        users:tecnico_id (
          id,
          nombre
        )
      `)
      .single()

    if (updateError) {
      throw updateError
    }

    // Quién cambió el total y desde qué monto (historial interno de la orden).
    if (updateData.costo_final !== undefined) {
      await registrarCambioTotal({
        ordenId: id,
        organizationId: organizationId!,
        userId: userId!,
        rol: role,
        antes: orden.costo_final,
        despues: updateData.costo_final,
        origen: "EDICION",
      })
    }

    // Registrar evento en orden_eventos para timeline público. Se espera: la ficha
    // vuelve a leer la orden enseguida y muestra desde cuándo está en este estado.
    const estadoFinal = updateData.estado
    if (estadoFinal && estadoFinal !== orden.estado) {
      // PRESUPUESTADO -> APROBADO se marca con el mismo tipo que usan las
      // vías de aprobación de cotización (portal + firma presencial), para
      // que el timeline lo muestre de forma consistente sin importar por
      // dónde se aprobó. El resto de las transiciones siguen siendo genéricas.
      const esAprobacionManual = orden.estado === "PRESUPUESTADO" && estadoFinal === "APROBADO"
      try {
        const { error: eventoError } = await supabaseAdmin.from("orden_eventos").insert({
          orden_id: id,
          organization_id: organizationId!,
          tipo: esAprobacionManual ? "PRESUPUESTO_APROBADO" : "CAMBIO_ESTADO",
          estado_anterior: orden.estado,
          estado_nuevo: estadoFinal,
          descripcion: `Estado cambiado de ${orden.estado} a ${estadoFinal}`,
          created_by: userId,
        })
        if (eventoError) console.error("Error inserting orden_evento:", eventoError)
      } catch (err) { console.error("Error inserting orden_evento:", err) }

      // Liberar la reserva de los repuestos al cancelar. Se espera (antes era
      // fire-and-forget y su `error` no se leía): desde la 431 la RPC solo
      // actúa si la orden sigue CANCELADO y libera la reserva propia, así que
      // es idempotente y no se cruza con una reactivación inmediata. Un fallo
      // no deshace la cancelación, pero queda registrado.
      if (estadoFinal === "CANCELADO") {
        try {
          const { error: liberarError } = await supabaseAdmin.rpc("liberar_reservas_orden", {
            p_orden_id: id,
            p_user_id: userId,
          })
          if (liberarError) console.error(`Error releasing order reservations for ${id}:`, liberarError)
        } catch (err) { console.error("Error releasing order reservations:", err) }
      }
    }

    if (data.presupuesto !== undefined && data.presupuesto !== null && data.presupuesto !== orden.presupuesto) {
      void (async () => {
        try {
          await supabaseAdmin.from("orden_eventos").insert({
            orden_id: id,
            organization_id: organizationId!,
            tipo: "PRESUPUESTO_DEFINIDO",
            descripcion: `Presupuesto definido: ${formatMontoPublico(data.presupuesto!, (orden.organizations as any)?.moneda)}`,
            metadata: { presupuesto: data.presupuesto },
            created_by: userId,
          })
        } catch (err) { console.error("Error inserting orden_evento:", err) }
      })()
    }

    if (data.diagnostico !== undefined && data.diagnostico !== orden.diagnostico) {
      void (async () => {
        try {
          await supabaseAdmin.from("orden_eventos").insert({
            orden_id: id,
            organization_id: organizationId!,
            tipo: "NOTA",
            descripcion: `Diagnóstico actualizado`,
            metadata: { diagnostico: data.diagnostico },
            created_by: userId,
          })
        } catch (err) { console.error("Error inserting orden_evento:", err) }
      })()
    }

    // Auditoría
    const audit = createAuditLogger(organizationId!, userId!, request)
    // El embed de NC solo sirve para el guard de costo_final: no es parte de la
    // orden y no se lee en updatedOrden, así que no cuenta como cambio.
    const { notas_credito: _notasCredito, ...ordenParaAuditoria } = orden
    const changes = diffObjects(ordenParaAuditoria, updatedOrden)
    await audit.update("ordenes_servicio", id, changes.before, changes.after)

    // Notificaciones al cliente
    const cliente = orden.clientes as any
    const org = orden.organizations as any

    // Webhook outbound: orden.estado_cambiado (fire-and-forget)
    if (estadoFinal && estadoFinal !== orden.estado) {
      despuesDeResponder(emitWebhookEvent(organizationId!, "orden.estado_cambiado", {
        id,
        numeroOrden: orden.numero_orden ?? null,
        estadoAnterior: orden.estado,
        estadoNuevo: estadoFinal,
        dispositivo: orden.dispositivo ?? null,
        clienteId: (orden.clientes as any)?.id ?? null,
      }).catch(() => {}))
    }

    const presupuestoCambio =
      data.presupuesto !== undefined &&
      data.presupuesto !== null &&
      data.presupuesto !== orden.presupuesto

    // Notificación de cambio de estado
    if (estadoFinal && estadoFinal !== orden.estado && !(estadoFinal === "PRESUPUESTADO" && presupuestoCambio)) {
      despuesDeResponder(queueNotification({
        organizationId: organizationId!,
        sucursalId: (orden as any).sucursal_id ?? null,
        ordenId: id,
        clienteId: cliente.id,
        tipo: "CAMBIO_ESTADO",
        context: {
          organizationName: org.nombre_mostrar || org.nombre,
          organizationSlug: org.slug,
          moneda: org.moneda || "ARS",
          zonaHoraria: org.zona_horaria || "America/Argentina/Buenos_Aires",
          cliente: {
            id: cliente.id,
            nombre: cliente.nombre,
            email: cliente.email,
            telefono: cliente.telefono,
          },
          orden: {
            id: id,
            numeroOrden: orden.numero_orden,
            dispositivo: orden.dispositivo,
            estado: estadoFinal,
            estadoAnterior: orden.estado,
            presupuesto: orden.presupuesto,
            publicToken: orden.public_token,
            // Técnico efectivo: el reasignado en este request si vino, si no el actual.
            tecnicoId: (data.tecnicoId !== undefined ? data.tecnicoId : orden.tecnico_id) ?? null,
          },
        },
      }).catch(err => console.error("Error queueing notification:", err)))
    }

    // Notificación de presupuesto definido
    if (presupuestoCambio) {
      despuesDeResponder(queueNotification({
        organizationId: organizationId!,
        sucursalId: (orden as any).sucursal_id ?? null,
        ordenId: id,
        clienteId: cliente.id,
        tipo: "PRESUPUESTO_DEFINIDO",
        context: {
          organizationName: org.nombre_mostrar || org.nombre,
          organizationSlug: org.slug,
          moneda: org.moneda || "ARS",
          zonaHoraria: org.zona_horaria || "America/Argentina/Buenos_Aires",
          cliente: {
            id: cliente.id,
            nombre: cliente.nombre,
            email: cliente.email,
            telefono: cliente.telefono,
          },
          orden: {
            id: id,
            numeroOrden: orden.numero_orden,
            dispositivo: orden.dispositivo,
            estado: updatedOrden.estado,
            presupuesto: data.presupuesto,
            publicToken: orden.public_token,
          },
        },
      }).catch(err => console.error("Error queueing notification:", err)))
    }

    // Mismos dos gates que el GET. Hoy el select del UPDATE no trae los embeds
    // repuestos_orden/cotizaciones, así que no hay costo que filtrar — pero
    // dejar los defaults en true hace que la corrección dependa de que nadie
    // agregue un embed. Se resuelven y se pasan explícitos.
    const vendedoresHabilitadosPut = role === "VENDEDOR"
      ? await resolveVendedoresHabilitados(organizationId!)
      : false

    return NextResponse.json(conTelefonoSegunPermiso(formatOrden(updatedOrden, {
      includeInventarioCost: hasInventarioAccess(role, vendedoresHabilitadosPut),
      includeCotizacionCost: canViewCotizacionCosts(role),
    }), verTelefono))
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error updating orden:", error)
    return NextResponse.json(
      { error: "Error al actualizar orden" },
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
    const { error, organizationId, userId, role } = autenticado
    if (error) return error

    const { id } = await params

    // Solo admins pueden eliminar órdenes. Va primero y sin leer nada: quien no es admin
    // recibe la misma respuesta para cualquier id, así que no dice nada de la orden.
    if (role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo administradores pueden eliminar órdenes" },
        { status: 403 }
      )
    }

    // Verificar que la orden existe y pertenece a la organización (un admin alcanza toda la org)
    const cargada = await cargarOrdenEnAlcance(id, actorDeSesion(autenticado), "ver", {
      select: `id, numero_orden, estado, ${RELACIONES_BLOQUEO_ORDEN}`,
    })
    if ("error" in cargada) return cargada.error
    const { cobros_orden, notas_credito, ...orden } = cargada.orden

    // El cargo de cuenta corriente no tiene FK a la orden: quedaría apuntando a nada.
    const { data: cargos, error: cargosError } = await supabaseAdmin
      .from("cuenta_corriente")
      .select("id")
      .eq("organization_id", organizationId!)
      .eq("referencia_tipo", "ORDEN")
      .eq("referencia_id", id)
      .eq("tipo", "CARGO")
      .is("revertido_at", null)
      .limit(1)
    if (cargosError) throw cargosError

    const motivo = motivoNoEliminable(
      { estado: orden.estado, cobros_orden, notas_credito },
      (cargos ?? []).length > 0,
    )
    if (motivo) return NextResponse.json({ error: motivo }, { status: 409 })

    // Eliminar la orden (las relaciones se eliminan en cascada por la DB)
    const { error: deleteError } = await supabaseAdmin
      .from("ordenes_servicio")
      .delete()
      .eq("id", id)
      .eq("organization_id", organizationId!)

    if (deleteError?.code === "23503") {
      return NextResponse.json({ error: MENSAJE_ORDEN_CON_DEPENDENCIAS }, { status: 409 })
    }
    if (deleteError) {
      throw deleteError
    }

    // Auditoría
    const audit = createAuditLogger(organizationId!, userId!, request)
    await audit.delete("ordenes_servicio", id, orden)

    return NextResponse.json({
      message: `Orden #${orden.numero_orden} eliminada correctamente`
    })
  } catch (error) {
    console.error("Error deleting orden:", error)
    return NextResponse.json(
      { error: "Error al eliminar orden" },
      { status: 500 }
    )
  }
}

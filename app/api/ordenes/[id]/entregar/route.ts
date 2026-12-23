import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { actorDeSesion, cargarOrdenEnAlcance } from "@/lib/ordenes/alcance"
import { supabaseAdmin } from "@/lib/supabase"
import { createAuditLogger, diffObjects } from "@/lib/audit"
import { queueNotification } from "@/lib/notifications/queue"
import { despuesDeResponder } from "@/lib/despues-de-responder"
import { addDaysInTimeZone, DEFAULT_TIMEZONE } from "@/lib/timezone"
import { MOTIVO_SIN_COBRO_LABELS, type MotivoSinCobro } from "@/lib/seguimiento-state"
import { resolverEstadoEntrega, esTransicionValida, ESTADO_LABELS } from "@/lib/orden-state-machine"
import { z } from "zod"
import { ALCANCES_CUBIERTOS, EXCLUSIONES_GARANTIA, esAlcanceCubierto, normalizarExclusiones } from "@/lib/garantias/cobertura"
import { leerConfigGarantias } from "@/lib/garantias/config-org"
import { notificarGarantiaCreada } from "@/lib/garantias/notificar"
import { rejectIfPractica } from "@/lib/onboarding/practica"
import { pendienteOrden, aplicadoNotasCreditoDeOrden, montoSaldadoDeOrden, NOTAS_CREDITO_APLICADO_EMBED } from "@/lib/ordenes/pendiente"
import { registrarCambioTotal } from "@/lib/ordenes/cambio-total"
import { detallePresupuestoSinCargar, detalleRepuestosSinDescontar } from "@/lib/ordenes/consumo-stock"
import { cotizacionesVigentesDeOrden } from "@/lib/cotizacion-presupuesto"

const entregarSchema = z.object({
  firmaClienteEntrega: z.string().optional().nullable(),
  firmaClienteMime: z.string().optional().nullable(),
  firmaEncargadoEntrega: z.string().optional().nullable(),
  firmaEncargadoMime: z.string().optional().nullable(),
  notasEntrega: z.string().optional().nullable(),
  diasGarantia: z.number().int().positive().optional(),
  notasGarantia: z.string().optional().nullable(),
  // Cobertura (444). alcance: sin la clave = el del presupuesto; null = sin
  // especificar. exclusiones: sin la clave = las de la org; [] = ninguna.
  alcanceGarantia: z.enum(ALCANCES_CUBIERTOS).nullable().optional(),
  exclusionesGarantia: z.array(z.enum(EXCLUSIONES_GARANTIA)).optional(),
  sinCobro: z.boolean().optional(),
  motivoSinCobro: z
    .enum(["NO_REPARABLE", "CORTESIA", "GARANTIA", "CLIENTE_DESISTIO", "OTRO"])
    .optional()
    .nullable(),
  // Confirmación del total en el momento de entregar. El operador ve el
  // resumen de repuestos e indica cuánto cobra y si ese número ya los incluye:
  // sin ese dato no se puede saber si sumarlos duplicaría el cobro, porque
  // hasta ahora el total se tipeaba a mano incluyéndolos.
  totalACobrar: z.number().min(0).optional(),
  incluyeRepuestos: z.boolean().optional(),
})

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, organizationId, userId, role } = autenticado
    if (error) return error

    const { id } = await params
    const body = await request.json()
    const data = entregarSchema.parse(body)

    // Obtener orden actual con cliente, dentro del alcance de quien llama
    const cargada = await cargarOrdenEnAlcance(id, actorDeSesion(autenticado), "entregar", {
      // El embed de NC alimenta el guard del total confirmado (no bajar de lo cobrado).
      select: `*, clientes(*), ${NOTAS_CREDITO_APLICADO_EMBED}`,
    })
    if ("error" in cargada) return cargada.error
    const { orden } = cargada

    // After the scope check, so a practice order of another branch is "not found" too.
    const practica = await rejectIfPractica(id, organizationId!)
    if (practica) return practica

    // Técnicos solo pueden entregar sus órdenes asignadas
    if (role === "TECNICO" && orden.tecnico_id !== userId) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 })
    }

    // Verificar que no esté ya entregada
    if (["ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO"].includes(orden.estado)) {
      return NextResponse.json({ error: "La orden ya fue entregada" }, { status: 400 })
    }

    const sinCobro = data.sinCobro === true
    const nuevoEstado = resolverEstadoEntrega(orden.estado, sinCobro)
    const esRetiro = nuevoEstado === "ENTREGADO_SIN_REPARACION"

    // La máquina de estados es la única autoridad sobre qué orígenes pueden
    // entregar: mismo criterio que usa el PUT genérico y el dropdown de la UI.
    // Antes este endpoint tenía su propia whitelist hardcodeada, que divergía
    // (permitía entregar sin cobro desde EN_REPARACION/ESPERANDO_REPUESTO, cosa
    // que ni la máquina de estados ni la UI habilitan).
    if (!esTransicionValida(orden.estado, nuevoEstado)) {
      return NextResponse.json(
        { error: `No se puede entregar una orden en estado "${ESTADO_LABELS[orden.estado as keyof typeof ESTADO_LABELS] ?? orden.estado}".` },
        { status: 400 }
      )
    }

    // Motivo sin cobro: si vino explícito lo usamos, sino derivamos del estado origen.
    // Para entregas con cobro normal, dejamos NULL.
    let motivoSinCobro: string | null = null
    if (sinCobro) {
      if (data.motivoSinCobro) {
        motivoSinCobro = data.motivoSinCobro
      } else {
        // Sugerencia automática (mirror de defaultMotivoSinCobro). Solo llegan
        // acá los estados que la máquina de estados habilita para entrega sin
        // cobro: RECIBIDO, EN_DIAGNOSTICO, REPARADO, SIN_REPARACION,
        // SIN_FALLA_DETECTADA. El resto queda bloqueado por esTransicionValida.
        const e = orden.estado
        if (e === "SIN_REPARACION") motivoSinCobro = "NO_REPARABLE"
        else if (e === "REPARADO") motivoSinCobro = "CORTESIA"
        else motivoSinCobro = "OTRO"
      }
    }

    // Total confirmado en la entrega. Si el operador dijo que su número NO
    // incluye los repuestos, se los sumamos a precio de VENTA (no al costo que
    // guarda precio_unitario). Se resuelve acá, antes del UPDATE, para que el
    // cargo a cuenta corriente de más abajo use el costo_final definitivo.
    let costoFinalConfirmado: number | null = null
    if (!sinCobro && data.totalACobrar !== undefined) {
      // Desde la migración 420 el costo_final sigue a servicios + repuestos. Si
      // el monto de la orden ES esa suma y el operador confirma ese mismo
      // número, los repuestos ya están adentro aunque destilde la casilla:
      // sumarlos otra vez los duplicaba. Un costo final tipeado a mano (no
      // coincide con la suma) sigue el camino de siempre.
      let confirmaElMontoSincronizado = false
      if (
        !data.incluyeRepuestos &&
        orden.costo_final != null &&
        Math.abs(parseFloat(orden.costo_final) - data.totalACobrar) < 0.005
      ) {
        const { data: sumaLineas, error: sumaError } = await supabaseAdmin.rpc("suma_lineas_orden", {
          p_orden_id: id,
        })
        confirmaElMontoSincronizado =
          !sumaError &&
          sumaLineas != null &&
          Math.abs(Number(sumaLineas) - data.totalACobrar) < 0.005
      }
      if (data.incluyeRepuestos || confirmaElMontoSincronizado) {
        costoFinalConfirmado = data.totalACobrar
      } else {
        const { data: repuestos, error: repuestosError } = await supabaseAdmin
          .from("repuestos_orden")
          .select("cantidad, precio_unitario, precio_venta_unitario, incluido_en_presupuesto")
          .eq("orden_id", id)
        // Sin la lista no se puede confirmar un total: con 0 saldría de menos.
        if (repuestosError) throw repuestosError

        // Con cotización vigente, un repuesto marcado como incluido ya está en
        // el presupuesto (migración 421) y no suma aparte.
        const hayCotizacion = (await cotizacionesVigentesDeOrden(id)).length > 0

        const totalRepuestos = (repuestos || []).reduce((sum, r: any) => {
          if (hayCotizacion && r.incluido_en_presupuesto) return sum
          // Fallback al costo en filas anteriores a la migración 286, que no
          // tienen precio de venta registrado.
          const precio =
            r.precio_venta_unitario !== null && r.precio_venta_unitario !== undefined
              ? parseFloat(r.precio_venta_unitario)
              : parseFloat(r.precio_unitario || "0")
          return sum + (r.cantidad || 0) * (precio || 0)
        }, 0)

        costoFinalConfirmado = data.totalACobrar + totalRepuestos
      }
      costoFinalConfirmado = Math.round(costoFinalConfirmado * 100) / 100

      // Mismo guard que el PUT de la orden: el total confirmado no puede quedar
      // por debajo de lo que ya se cobró (ni de lo que bajaron las notas de
      // crédito activas). Quedaría un pendiente negativo que nadie registra;
      // para devolver dinero está el flujo de devolución.
      const pendienteConfirmado = pendienteOrden({
        costoFinal: costoFinalConfirmado,
        descuentoCobro: parseFloat(orden.descuento_cobro || "0"),
        totalCobrado: parseFloat(orden.total_cobrado || "0"),
        aplicadoNotasCredito: aplicadoNotasCreditoDeOrden(orden),
      })
      if (pendienteConfirmado < 0) {
        const cobrado = parseFloat(orden.total_cobrado || "0")
        return NextResponse.json(
          {
            error: `El total a cobrar no puede ser menor a lo ya cobrado ($${cobrado.toLocaleString()}). Para devolver dinero al cliente hay que registrar una devolución.`,
          },
          { status: 400 }
        )
      }
    }

    const { data: updatedOrden, error: updateError } = await supabaseAdmin
      .from("ordenes_servicio")
      .update({
        estado: nuevoEstado,
        fecha_entrega: new Date().toISOString(),
        // fecha_completado es la fecha de devengo contable (reportes de
        // resultados, comisiones). Se escribe acá porque las tres transiciones
        // ENTREGADO* pueden alcanzarse sin pasar por REPARADO (p. ej.
        // SIN_FALLA_DETECTADA -> ENTREGADO), que es el único otro lugar del
        // repo que la setea (app/api/ordenes/[id]/route.ts). Condicional para
        // no pisar el devengo original de una orden reparada en un mes y
        // entregada en otro (reingreso).
        ...(!orden.fecha_completado ? { fecha_completado: new Date().toISOString() } : {}),
        ...(costoFinalConfirmado !== null ? { costo_final: costoFinalConfirmado } : {}),
        firma_cliente_entrega: data.firmaClienteEntrega || null,
        firma_cliente_entrega_mime: data.firmaClienteMime || null,
        firma_encargado_entrega: data.firmaEncargadoEntrega || null,
        firma_encargado_entrega_mime: data.firmaEncargadoMime || null,
        entregado_por_user_id: userId,
        notas_entrega: data.notasEntrega,
        motivo_sin_cobro: motivoSinCobro,
      })
      .eq("id", id)
      .eq("organization_id", organizationId!)
      // Condicionado al estado que se leyó arriba: dos entregas simultáneas
      // (doble tap, dos operadores) leen las dos el mismo estado, pero solo una
      // encuentra la fila todavía así. La otra afecta 0 filas y se corta ACÁ,
      // antes de cargar deuda, crear garantía o consumir stock.
      .eq("estado", orden.estado)
      .select(`*, clientes(*), users:entregado_por_user_id(id, nombre, email), ${NOTAS_CREDITO_APLICADO_EMBED}`)
      .single()

    if (updateError) {
      // PGRST116: .single() sin filas, el estado cambió entre la lectura y el UPDATE.
      if ((updateError as { code?: string }).code === "PGRST116") {
        return NextResponse.json(
          { error: "La orden ya fue entregada o cambió de estado mientras se registraba la entrega. Recargá para ver su estado actual." },
          { status: 409 }
        )
      }
      throw updateError
    }

    // Quién cambió el total al entregar y desde qué monto (historial interno).
    if (costoFinalConfirmado !== null) {
      await registrarCambioTotal({
        ordenId: id,
        organizationId: organizationId!,
        userId: userId!,
        rol: role,
        antes: orden.costo_final,
        despues: costoFinalConfirmado,
        origen: "ENTREGA",
      })
    }

    // Registrar evento en orden_eventos para timeline público (fire-and-forget;
    // un fallo acá no debe abortar la entrega, mismo criterio que el PUT genérico
    // de ordenes usa para esta misma tabla).
    void (async () => {
      try {
        const descripcionBase = `Estado cambiado de ${orden.estado} a ${nuevoEstado}`
        const descripcion = motivoSinCobro
          ? `${descripcionBase} · Motivo: ${MOTIVO_SIN_COBRO_LABELS[motivoSinCobro as MotivoSinCobro] || motivoSinCobro}`
          : descripcionBase
        await supabaseAdmin.from("orden_eventos").insert({
          orden_id: id,
          organization_id: organizationId!,
          tipo: "CAMBIO_ESTADO",
          estado_anterior: orden.estado,
          estado_nuevo: nuevoEstado,
          descripcion,
          created_by: userId,
          ...(motivoSinCobro ? { metadata: { motivoSinCobro } } : {}),
        })
      } catch (err) { console.error("Error inserting orden_evento:", err) }
    })()

    // Saldo que queda tras la entrega. Se devuelve en la respuesta para que la
    // UI pueda encadenar el cobro sin recalcularlo por su cuenta (el cliente no
    // conoce el costo_final que se acaba de confirmar). Lo que ya bajaron las
    // notas de crédito activas no se carga a cuenta corriente.
    let pendienteCobro = sinCobro
      ? 0
      : Math.round(
          pendienteOrden({
            costoFinal: parseFloat(updatedOrden.costo_final || "0"),
            descuentoCobro: parseFloat(updatedOrden.descuento_cobro || "0"),
            totalCobrado: parseFloat(updatedOrden.total_cobrado || "0"),
            aplicadoNotasCredito: aplicadoNotasCreditoDeOrden(updatedOrden),
          }) * 100
        ) / 100

    // Fiado: si se entrega con saldo pendiente (y no es entrega sin cobro),
    // debitar la cuenta corriente del cliente.
    if (!sinCobro && orden.cliente_id) {
      const pendiente = pendienteCobro
      if (pendiente > 0) {
        const { data: cargo, error: fiadoError } = await supabaseAdmin.rpc("cargar_deuda_cuenta_corriente", {
          p_org_id: organizationId!,
          p_cliente_id: orden.cliente_id,
          p_monto: pendiente,
          p_referencia_tipo: "ORDEN",
          p_referencia_id: id,
          p_usuario_id: userId!,
          // Derived from the orden's own sucursal_id (parent record), not the
          // current operator's active cookie.
          p_sucursal_id: (orden as any).sucursal_id ?? null,
        })
        if (fiadoError && (fiadoError as { code?: string }).code === "23505") {
          // El índice único de la migración 388 no admite dos cargos vivos de la
          // misma orden: la deuda ya estaba cargada, no se duplica.
          console.warn(`[entregar] la orden ${id} ya tenía su cargo en cuenta corriente; no se duplica`)
        } else if (fiadoError) {
          // No abortar la entrega por un error de CC; registrar y seguir
          // (mismo criterio que consumir_reservas más abajo).
          console.error("Error cargando fiado a cuenta corriente:", fiadoError)
        } else {
          // Migración 430: con saldo a favor el CARGO salda la orden en el acto
          // (cobro "Saldado con la cuenta corriente"). Lo saldado ya no se
          // cobra: la UI no abre el cobro por un saldo que no existe.
          pendienteCobro = Math.max(
            0,
            Math.round((pendienteCobro - montoSaldadoDeOrden(cargo, id)) * 100) / 100
          )
        }
      }
    }

    // Obtener datos de organización (zona horaria necesaria para calcular el
    // vencimiento de garantía como día calendario en la tz del taller)
    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("nombre, nombre_mostrar, slug, moneda, zona_horaria")
      .eq("id", organizationId!)
      .single()

    const zonaHoraria = org?.zona_horaria || DEFAULT_TIMEZONE

    // Garantía de la reparación: corre desde la entrega (solo entregas
    // normales, no retiros ni sin cobro). Los días los manda la UI, que los
    // precarga del presupuesto o del valor por defecto de la org. El alcance y
    // las exclusiones van en sus columnas (444), ya no pegados en las notas.
    //
    // Un fallo acá NO cancela la entrega (el equipo ya se entregó), pero antes
    // se tragaba en silencio: ahora se registra y se devuelve como
    // `garantiaWarning` para que la UI avise y se pueda crear a mano.
    let garantiaCreada: { id: string; dias_validez: number; fecha_vencimiento: string } | null = null
    let garantiaWarning: string | null = null
    if (data.diasGarantia && !esRetiro && !sinCobro) {
      const presupuesto = (orden as any).garantia_presupuesto_alcance
      const alcance =
        data.alcanceGarantia !== undefined ? data.alcanceGarantia : esAlcanceCubierto(presupuesto) ? presupuesto : null
      // Ya validadas por el schema (antes de entregar): acá solo se ordenan y deduplican.
      const exclusionesPedidas = normalizarExclusiones(data.exclusionesGarantia)
      const exclusiones =
        data.exclusionesGarantia !== undefined && exclusionesPedidas.ok
          ? exclusionesPedidas.valor
          : (await leerConfigGarantias(organizationId!)).exclusionesDefault
      const { data: garantia, error: garantiaError } = await supabaseAdmin
        .from("garantias")
        .insert({
          orden_id: id,
          dias_validez: data.diasGarantia,
          fecha_inicio: new Date().toISOString(),
          fecha_vencimiento: addDaysInTimeZone(data.diasGarantia, zonaHoraria),
          notas: data.notasGarantia?.trim() || null,
          alcance,
          exclusiones,
        })
        .select("id, dias_validez, fecha_vencimiento")
        .single()

      if (garantiaError || !garantia) {
        console.error(`[entregar] no se pudo registrar la garantía de la orden ${id}:`, garantiaError)
        garantiaWarning =
          "La orden se entregó pero no se pudo registrar la garantía. Registrala desde el detalle de la orden."
      } else {
        garantiaCreada = garantia
      }
    }

    // Consume reserved stock: deduct from physical stock + release reservation.
    //
    // supabaseAdmin.rpc() NO lanza ante un error de Postgres: resuelve con
    // { data, error }. El try/catch solo no alcanzaba — hay que leer `error`,
    // si no un fallo del consumo deja el stock reservado para siempre sin que
    // nadie se entere (era el caso cuando el descuento por deposito abortaba).
    //
    // El fallo NO cancela la entrega: el equipo ya se le dio al cliente y
    // bloquear el cierre por un problema de inventario seria peor. Se registra
    // y se devuelve como advertencia para que quede visible.
    let stockWarning: string | null = null
    try {
      const { data: consumoResult, error: consumoError } = await supabaseAdmin.rpc(
        "consumir_reservas_orden",
        { p_orden_id: id, p_user_id: userId }
      )

      if (consumoError) {
        stockWarning =
          "La orden se entregó, pero no se pudo descontar el stock de los repuestos. Revisá el inventario."
        console.error(
          `[entregar] consumir_reservas_orden falló para la orden ${id}:`,
          consumoError
        )
      } else if (consumoResult && (consumoResult as any).success !== true) {
        stockWarning =
          "La orden se entregó, pero el descuento de stock de los repuestos quedó incompleto."
        console.error(
          `[entregar] consumir_reservas_orden devolvió un resultado inesperado para la orden ${id}:`,
          consumoResult
        )
      } else {
        // Desde la 431 un repuesto sin stock no frena a los demás: se saltea y
        // vuelve en itemsPendientes. Se nombra cuáles para poder ajustarlos.
        const sinDescontar = detalleRepuestosSinDescontar(consumoResult)
        if (sinDescontar) {
          stockWarning = `La orden se entregó, pero no se pudo descontar el stock de: ${sinDescontar}. El resto de los repuestos se descontó. Revisá el inventario.`
          console.error(
            `[entregar] consumir_reservas_orden dejó repuestos sin descontar en la orden ${id}:`,
            consumoResult
          )
        }
        // En un retiro sin reparar es lo esperado: no se usaron.
        const sinCargar = esRetiro ? null : detallePresupuestoSinCargar(consumoResult)
        if (sinCargar) {
          stockWarning = [stockWarning, `El presupuesto incluía repuestos que no se cargaron en la orden: ${sinCargar}. El stock no se descontó: si los usaste, cargalos en la orden.`]
            .filter(Boolean)
            .join(" ")
        }
      }
    } catch (consumeErr) {
      stockWarning =
        "La orden se entregó, pero no se pudo descontar el stock de los repuestos. Revisá el inventario."
      console.error("Error consuming order reservations on delivery:", consumeErr)
    }

    // Registrar auditoría
    const audit = createAuditLogger(organizationId!, userId!, request)
    // El embed de NC solo sirve para calcular el pendiente: no es parte de la
    // orden y no se lee en `orden`, así que no cuenta como cambio.
    const { notas_credito: _notasCredito, ...updatedOrdenParaAuditoria } = updatedOrden
    const { notas_credito: _notasCreditoAntes, ...ordenParaAuditoria } = orden
    const changes = diffObjects(ordenParaAuditoria, updatedOrdenParaAuditoria)
    await audit.update("ordenes_servicio", id, changes.before, changes.after)

    // Encolar notificación de entrega
    const cliente = orden.clientes as any
    if (cliente) {
      despuesDeResponder(queueNotification({
        organizationId: organizationId!,
        sucursalId: (orden as any).sucursal_id ?? null,
        ordenId: id,
        clienteId: cliente.id,
        tipo: "CAMBIO_ESTADO",
        context: {
          organizationName: org?.nombre_mostrar || org?.nombre || "",
          organizationSlug: org?.slug,
          moneda: org?.moneda || "ARS",
          zonaHoraria: org?.zona_horaria || "America/Argentina/Buenos_Aires",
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
            estado: nuevoEstado,
            estadoAnterior: orden.estado,
            publicToken: orden.public_token,
          },
        },
      }).catch(err => console.error("Error queueing notification:", err)))
    }

    // Mismo aviso que el alta manual de garantía (POST /api/garantias).
    if (garantiaCreada) {
      notificarGarantiaCreada({
        organizationId: organizationId!,
        sucursalId: (orden as any).sucursal_id ?? null,
        org,
        cliente,
        orden: { ...orden, estado: nuevoEstado },
        garantia: garantiaCreada,
      })
    }

    return NextResponse.json({
      id: updatedOrden.id,
      numeroOrden: updatedOrden.numero_orden,
      codigoOrden: updatedOrden.codigo_orden,
      estado: updatedOrden.estado,
      fechaEntrega: updatedOrden.fecha_entrega,
      notasEntrega: updatedOrden.notas_entrega,
      entregadoPor: updatedOrden.users,
      // Lo usa la UI para encadenar el cobro apenas se cierra la entrega.
      pendienteCobro,
      // Presente solo si el descuento de stock fallo: la entrega se completo
      // igual, pero el inventario quedo sin ajustar y hay que revisarlo.
      ...(stockWarning ? { warning: stockWarning } : {}),
      // Presente solo si la garantía pedida no se pudo registrar.
      ...(garantiaWarning ? { garantiaWarning } : {}),
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0].message }, { status: 400 })
    }
    console.error("Error registering delivery:", error)
    return NextResponse.json({ error: "Error al registrar entrega" }, { status: 500 })
  }
}

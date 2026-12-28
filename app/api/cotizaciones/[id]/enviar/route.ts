import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { cotizacionEnAlcance, resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { generateCotizacionPDF } from "@/lib/pdf"
import { buildCotizacionPdfExtras } from "@/lib/cotizacion-pdf"
import { sendCotizacionEmail } from "@/lib/email"
import { hasPlanFeature } from "@/lib/subscriptions"
import { montoCalculadoDeOrden } from "@/lib/cotizacion-presupuesto"
import { marcarOriginalReemplazada } from "@/lib/cotizacion-revision"
import { esInforme } from "@/lib/cotizacion-informe"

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

    // Obtener cotización con LEFT join (standalone support)
    const { data: cotizacion, error: fetchError } = await supabaseAdmin
      .from("cotizaciones")
      .select(`
        *,
        ordenes_servicio!cotizaciones_orden_id_fkey (
          id, numero_orden, dispositivo, problema_reportado, diagnostico, organization_id, sucursal_id, tecnico_id,
          clientes (*),
          organizations (id, nombre, nombre_mostrar, slug, email, telefono, direccion, logo_url, moneda, zona_horaria)
        ),
        clientes (*),
        sectores_cliente (id, nombre),
        items_cotizacion (*)
      `)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .single()

    // Out of the caller's branch scope = same answer as a missing quote, before
    // anything is sent or marked.
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    if (fetchError || !cotizacion || !cotizacionEnAlcance(alcance, cotizacion)) {
      return NextResponse.json({ error: "Cotización no encontrada" }, { status: 404 })
    }

    // TECNICO sólo puede enviar cotizaciones creadas por él mismo
    if (role === "TECNICO" && cotizacion.created_by !== userId) {
      return NextResponse.json({ error: "No autorizado para enviar esta cotización" }, { status: 403 })
    }

    const orden = cotizacion.ordenes_servicio
    const cliente = orden?.clientes || cotizacion.clientes

    // Verificar que el cliente tenga email
    if (!cliente?.email) {
      return NextResponse.json({ error: "El cliente no tiene email registrado" }, { status: 400 })
    }

    // Get org info
    let org = orden?.organizations
    if (!org) {
      const { data: orgData } = await supabaseAdmin
        .from("organizations")
        .select("id, nombre, nombre_mostrar, slug, email, telefono, direccion, logo_url, moneda, zona_horaria")
        .eq("id", organizationId!)
        .single()
      org = orgData
    }

    // Una revision nace sin fecha_vencimiento a proposito: heredar la de la
    // original podria crearla ya vencida. Pero el vencimiento tiene que existir
    // para cuando el cliente la recibe — si no, el PDF que se le manda y la
    // pantalla de seguimiento le muestran "válida hasta" en blanco, y una
    // oferta sin plazo no es una oferta. Se le asigna al enviarla, con la
    // validez configurada por la organizacion, igual que hace duplicar/.
    // Sólo se completa si está vacía: si el taller ya le puso una fecha al
    // editar la revisión, esa manda.
    let fechaVencimiento: string | null = cotizacion.fecha_vencimiento ?? null
    if (!fechaVencimiento && cotizacion.revision_de) {
      const { data: orgConfig } = await supabaseAdmin
        .from("organizations")
        .select("cotizacion_validez_dias")
        .eq("id", organizationId!)
        .single()

      const validezDias = orgConfig?.cotizacion_validez_dias || 30
      const vencimiento = new Date()
      vencimiento.setDate(vencimiento.getDate() + validezDias)
      fechaVencimiento = vencimiento.toISOString()
    }

    // Generar PDF
    const pdfExtras = await buildCotizacionPdfExtras(cotizacion)

    const pdfBuffer = await generateCotizacionPDF({
      ...pdfExtras,
      numeroCotizacion: cotizacion.numero_cotizacion,
      fecha: cotizacion.created_at,
      fechaVencimiento,
      cliente: {
        nombre: cliente.nombre,
        telefono: cliente.telefono,
        email: cliente.email,
        direccion: cliente.direccion,
      },
      sector: cotizacion.sectores_cliente ? {
        nombre: cotizacion.sectores_cliente.nombre,
      } : undefined,
      orden: orden ? {
        numeroOrden: orden.numero_orden,
        dispositivo: orden.dispositivo,
        problemaReportado: orden.problema_reportado,
      } : undefined,
      items: cotizacion.items_cotizacion,
      subtotal: cotizacion.subtotal,
      iva: cotizacion.iva,
      total: cotizacion.total,
      notas: cotizacion.notas,
      terminos: cotizacion.terminos,
      descuentoGlobalTipo: cotizacion.descuento_global_tipo,
      descuentoGlobalValor: cotizacion.descuento_global_valor,
      ivaPorcentaje: cotizacion.iva_porcentaje,
      nombreEmpresa: org?.nombre_mostrar || org?.nombre || "STApp",
      telefonoEmpresa: org?.telefono,
      direccionEmpresa: org?.direccion,
      logoUrl: org?.logo_url,
      firmaAprobacion: cotizacion.firma_aprobacion,
      firmaMime: cotizacion.firma_mime,
      fechaAprobacion: cotizacion.fecha_aprobacion,
      moneda: org?.moneda || "ARS",
      zonaHoraria: org?.zona_horaria || "America/Argentina/Buenos_Aires",
    })

    // Enviar email
    await sendCotizacionEmail({
      email: cliente.email,
      nombreCliente: cliente.nombre,
      numeroCotizacion: cotizacion.numero_cotizacion,
      numeroOrden: orden?.numero_orden,
      total: cotizacion.total,
      fechaVencimiento,
      pdfBuffer,
      moneda: org?.moneda || "ARS",
      zonaHoraria: org?.zona_horaria || "America/Argentina/Buenos_Aires",
      nombreTaller: org?.nombre_mostrar || org?.nombre || "Servicio Técnico",
      logoUrl: org?.logo_url,
      slug: org?.slug,
      publicToken: cotizacion.public_token,
      emailTaller: org?.email,
      telefonoTaller: org?.telefono,
      diagnostico: pdfExtras.diagnosticoTecnico || pdfExtras.diagnosticoOrden,
      esInforme: esInforme({
        cantidadItems: cotizacion.items_cotizacion?.length || 0,
        veredicto: cotizacion.veredicto,
      }),
    })

    // Actualizar estado a ENVIADA (y persistir el vencimiento recien asignado,
    // para que la pantalla de seguimiento muestre lo mismo que el PDF enviado).
    const { error: enviadaError } = await supabaseAdmin
      .from("cotizaciones")
      .update({
        estado: "ENVIADA",
        ...(fechaVencimiento !== (cotizacion.fecha_vencimiento ?? null)
          ? { fecha_vencimiento: fechaVencimiento }
          : {}),
      })
      .eq("id", id)

    // El correo ya salió. Sin la marca no se sigue: reemplazar la original o mover la orden
    // por un presupuesto que figura en borrador dejaría las cuentas cruzadas.
    if (enviadaError) {
      console.error("[enviar] el correo salió pero la cotización no quedó ENVIADA", id, enviadaError)
      return NextResponse.json(
        { error: "El correo le llegó al cliente, pero el presupuesto no quedó marcado como enviado. Volvé a enviarlo en unos minutos para completarlo." },
        { status: 500 }
      )
    }

    // Una revision reemplaza a su original recien cuando se envia. Antes de eso
    // es un borrador que se puede abandonar sin dejar huerfana a la aceptada.
    // Tiene que ir ANTES del recalculo de abajo: si quedara despues, la suma
    // contaria la aceptada Y su revision, y el presupuesto de la orden se
    // duplicaria.
    await marcarOriginalReemplazada(cotizacion, organizationId!)

    // Si la cotización está vinculada a una orden, transicionar a PRESUPUESTADO
    // automáticamente. Un informe tecnico no: no hay presupuesto que esperar y
    // el equipo sigue en el mostrador hasta que el cliente lo retire.
    const { count: itemsCount } = await supabaseAdmin
      .from("items_cotizacion")
      .select("id", { count: "exact", head: true })
      .eq("cotizacion_id", id)

    const emiteInforme = esInforme({
      cantidadItems: itemsCount || 0,
      veredicto: (cotizacion as any).veredicto,
    })

    if (orden && orden.id && !emiteInforme) {
      const validStates = ["RECIBIDO", "EN_DIAGNOSTICO"]
      const { data: ordenActual } = await supabaseAdmin
        .from("ordenes_servicio")
        .select("id, estado")
        .eq("id", orden.id)
        .single()

      if (ordenActual && validStates.includes(ordenActual.estado)) {
        const estadoAnterior = ordenActual.estado
        const { monto: totalPresupuesto } = await montoCalculadoDeOrden(orden.id)
        const { error: ordenError } = await supabaseAdmin
          .from("ordenes_servicio")
          .update({
            estado: "PRESUPUESTADO",
            presupuesto: totalPresupuesto,
            costo_final: totalPresupuesto,
          })
          .eq("id", orden.id)

        if (ordenError) {
          console.error("[enviar] la orden no pasó a PRESUPUESTADO", orden.id, ordenError)
          return NextResponse.json(
            { error: "El presupuesto se envió, pero la orden no se actualizó y sigue en el estado anterior. Volvé a enviarlo en unos minutos para completarlo." },
            { status: 500 }
          )
        }

        // Registrar evento
        await supabaseAdmin.from("orden_eventos").insert({
          orden_id: orden.id,
          organization_id: organizationId,
          tipo: "CAMBIO_ESTADO",
          estado_anterior: estadoAnterior,
          estado_nuevo: "PRESUPUESTADO",
          descripcion: `Cotización ${cotizacion.numero_cotizacion} enviada al cliente`,
          metadata: { cotizacionId: id },
        })
      }
    }

    return NextResponse.json({
      message: "Cotización enviada exitosamente",
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("Error sending cotizacion:", message)
    return NextResponse.json({ error: `Error al enviar la cotización: ${message}` }, { status: 500 })
  }
}

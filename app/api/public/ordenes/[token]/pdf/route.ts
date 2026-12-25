import { NextResponse } from "next/server"
import { generateOrdenPDF, OrdenPDFData } from "@/lib/pdf"
import { getOrderByPublicToken } from "@/lib/public-token"
import { getDeviceTypeLabel } from "@/lib/device-types"
import { supabaseAdmin } from "@/lib/supabase"
import { contactoPublico } from "@/lib/contacto-publico"
import { cargarAvancesVisibles } from "@/lib/ordenes/avances-server"
import { headers } from "next/headers"
import { getTerminologia } from "@/lib/terminologia-server"
import { listarDanosOrden } from "@/lib/ordenes/danos-server"
import { aplicadoNotasCreditoDeOrden, NOTAS_CREDITO_APLICADO_EMBED } from "@/lib/ordenes/pendiente"

/** Monto de la base (numeric llega como número o texto); null si no está cargado. */
const monto = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v) || 0)

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params

    const { orden, error } = await getOrderByPublicToken(token, `
        *,
        tipos_dispositivo:tipo_dispositivo_id(nombre),
        clientes (*),
        organizations (*),
        users:entregado_por_user_id (
          nombre
        ),
        sectores_cliente (
          nombre
        ),
        sucursales:sucursal_id ( telefono, direccion, deleted_at ),
        ${NOTAS_CREDITO_APLICADO_EMBED}
      `)
    if (error) return error

    // Fetch checklist data
    const { data: checklistData } = await supabaseAdmin
      .from("checklist_recepcion")
      .select(`
        valores, notas, firma_cliente, firma_mime,
        checklist_templates (
          checklist_template_items (id, label, orden)
        )
      `)
      .eq("orden_id", orden.id)
      .maybeSingle()

    // Firma del lote solo cuando la orden vino de una recepcion multiple.
    // Con recepcion_id en NULL (flujo clasico) no se hace ninguna query extra.
    let firmaRecepcionLote: string | null = null
    if (orden.recepcion_id) {
      const { data: recepcion } = await supabaseAdmin
        .from("recepciones")
        .select("firma_cliente")
        .eq("id", orden.recepcion_id)
        .maybeSingle()
      firmaRecepcionLote = recepcion?.firma_cliente ?? null
    }

    // Fetch intake photos
    const { data: fotosData } = await supabaseAdmin
      .from("fotos_orden")
      .select("url, descripcion")
      .eq("orden_id", orden.id)
      .eq("tipo", "INGRESO")
      .order("created_at", { ascending: true })
      .limit(4)

    // Timeline de estados: mismo dato que ya se expone en la pagina de
    // seguimiento (endpoint /timeline, via orden_eventos). Es lo UNICO del
    // expediente que se agrega a esta copia publica junto con diagnostico y
    // codigoOrden — nada de costos, cliente fiscal, sucursal ni repuestos.
    // (Más abajo se suman los avances que el taller marcó visibles para el
    // cliente; los internos nunca salen.)
    const { data: tiemposData } = await supabaseAdmin
      .from("orden_tiempos_estado")
      .select("estado, inicio")
      .eq("orden_id", orden.id)
      .order("inicio", { ascending: true })

    // Build base URL for QR
    const headersList = await headers()
    const host = headersList.get("host") || "localhost:3000"
    const proto = headersList.get("x-forwarded-proto") || "https"
    const baseUrl = `${proto}://${host}`

    const cliente = orden.clientes as any
    const org = orden.organizations as any
    // El mismo contacto que muestra la página de seguimiento: el de la sucursal de la orden.
    const contacto = contactoPublico(org, orden.sucursales as any)
    const entregadoPorUser = orden.users as any
    const sectorObj = orden.sectores_cliente as any
    const tipoDisp = orden.tipos_dispositivo as any

    // Build checklist items with labels
    let checklistItems: Array<{ label: string; valor: boolean | string | null }> | null = null
    if (checklistData?.checklist_templates) {
      const templateItems = (checklistData.checklist_templates as any).checklist_template_items || []
      const valores = typeof checklistData.valores === "string"
        ? JSON.parse(checklistData.valores)
        : checklistData.valores || {}
      const sortedItems = [...templateItems].sort((a: any, b: any) => (a.orden || 0) - (b.orden || 0))
      checklistItems = sortedItems.map((item: any) => ({
        label: item.label,
        valor: valores[item.id] ?? null,
      })).filter((item: any) => item.valor !== null && item.valor !== undefined)
    }

    // Timeline: primera ocurrencia de cada estado (orden_tiempos_estado ya
    // viene ordenado por inicio ascendente).
    const timelineSeen = new Set<string>()
    const timelineAll = ((tiemposData || []) as any[])
      .filter((t) => {
        if (timelineSeen.has(t.estado)) return false
        timelineSeen.add(t.estado)
        return true
      })
      .map((t) => ({ estado: t.estado, fecha: new Date(t.inicio) }))
    const timeline = timelineAll.length > 0 ? timelineAll : null

    // Avances que el taller marcó visibles para el cliente (solo se dibujan en la hoja de entrega).
    const avances = await cargarAvancesVisibles(orden.id, orden.organization_id)

    // Estado físico al ingreso: si la tabla de daños no está disponible, el PDF sale igual sin el bloque.
    const estadoFisico = await listarDanosOrden(orden.id, orden.organization_id, { incluirAutor: false }).catch((e) => {
      console.error("No se pudo cargar el estado físico para el PDF:", e)
      return null
    })

    // Preparar datos para el PDF
    const pdfData: OrdenPDFData = {
      numeroOrden: orden.numero_orden,
      fechaIngreso: new Date(orden.fecha_ingreso),
      fechaPrometida: orden.fecha_prometida ? new Date(orden.fecha_prometida) : null,
      cliente: {
        nombre: cliente.nombre,
        telefono: cliente.telefono,
        email: cliente.email,
        direccion: cliente.direccion,
      },
      dispositivo: orden.dispositivo,
      tipoDispositivo: getDeviceTypeLabel(orden.tipo_dispositivo, tipoDisp?.nombre),
      marca: orden.marca,
      color: orden.color,
      imei: orden.imei,
      problemaReportado: orden.problema_reportado,
      accesorios: orden.accesorios,
      codigoAccesoDispositivo: orden.password_dispositivo,
      presupuesto: orden.presupuesto,
      trabajoARealizar: orden.trabajo_a_realizar ?? null,
      observaciones: orden.observaciones,
      nombreEmpresa: org?.nombre_mostrar || org?.nombre,
      telefonoEmpresa: contacto.telefono ?? undefined,
      direccionEmpresa: contacto.direccion ?? undefined,
      ciudadEmpresa: org?.ciudad,
      provinciaEmpresa: org?.provincia,
      codigoPostalEmpresa: org?.codigo_postal,
      logoUrl: org?.logo_url,
      moneda: org?.moneda || "ARS",
      zonaHoraria: org?.zona_horaria || "America/Argentina/Buenos_Aires",
      pais: org?.pais,
      estado: orden.estado,
      fechaEntrega: orden.fecha_entrega ? new Date(orden.fecha_entrega) : null,
      firmaClienteEntrega: orden.firma_cliente_entrega,
      firmaClienteEntregaMime: orden.firma_cliente_entrega_mime,
      firmaEncargadoEntrega: orden.firma_encargado_entrega,
      firmaEncargadoEntregaMime: orden.firma_encargado_entrega_mime,
      entregadoPor: entregadoPorUser?.nombre || null,
      notasEntrega: orden.notas_entrega,
      sector: sectorObj?.nombre || null,
      recepcionTerminos: org?.recepcion_terminos || undefined,
      publicToken: orden.public_token,
      baseUrl,
      sena: typeof orden.sena === "number" && orden.sena > 0 ? orden.sena : null,
      metodoPagoSena: orden.metodo_pago_sena,
      checklistItems,
      checklistNotas: checklistData?.notas || null,
      firmaRecepcion: checklistData?.firma_cliente ?? firmaRecepcionLote,
      firmaRecepcionMime: checklistData?.firma_mime || null,
      fotosIngreso: fotosData && fotosData.length > 0 ? fotosData : null,
      soloCliente: true,
      // Del expediente (Task D2): SOLO estos tres campos. Ya son publicos en
      // la pagina de seguimiento (diagnostico y codigo_orden via
      // /api/public/ordenes/[token], timeline equivalente via
      // /api/public/ordenes/[token]/timeline). Nada de datos fiscales del
      // cliente, sucursal, tecnico, ni el detalle de repuestos y sus precios.
      codigoOrden: orden.codigo_orden,
      diagnostico: orden.diagnostico,
      timeline,
      avances,
      estadoFisico,
      // Total y saldo reales: sin esto una orden pagada le mostraba al cliente
      // el presupuesto entero como saldo.
      costoFinal: monto(orden.costo_final),
      totalCobrado: monto(orden.total_cobrado),
      descuentoCobro: monto(orden.descuento_cobro),
      aplicadoNotasCredito: aplicadoNotasCreditoDeOrden(orden),
      motivoSinCobro: orden.motivo_sin_cobro ?? null,
    }

    // Resolver terminología configurable y generar PDF
    const terminologia = await getTerminologia(orden.organization_id)
    pdfData.terminologia = terminologia
    const pdfBuffer = await generateOrdenPDF(pdfData)

    // Retornar PDF (convertir Buffer a Uint8Array)
    return new NextResponse(new Uint8Array(pdfBuffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="orden-${orden.numero_orden}.pdf"`,
      },
    })
  } catch (error) {
    console.error("Error generating public orden PDF:", error)
    return NextResponse.json(
      { error: "Error al generar PDF" },
      { status: 500 }
    )
  }
}

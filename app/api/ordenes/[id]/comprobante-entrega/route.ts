import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { actorDeSesion, cargarOrdenEnAlcance } from "@/lib/ordenes/alcance"
import { supabaseAdmin } from "@/lib/supabase"
import { generateComprobanteEntregaPDF } from "@/lib/pdf"
import { getDeviceTypeLabel } from "@/lib/device-types"
import { leerConfigGarantias } from "@/lib/garantias/config-org"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const autenticado = await requireAuth()
    const { error, organizationId, userId, role } = autenticado
    if (error) return error

    const { id } = await params

    // Obtener orden con datos necesarios, dentro del alcance de quien llama
    const cargada = await cargarOrdenEnAlcance(id, actorDeSesion(autenticado), "ver", {
      select: `
        *,
        tipos_dispositivo:tipo_dispositivo_id(nombre),
        clientes(*),
        users:entregado_por_user_id(id, nombre, email)
      `,
    })
    if ("error" in cargada) return cargada.error
    const { orden } = cargada

    // Técnicos solo pueden ver comprobantes de sus órdenes asignadas
    if (role === "TECNICO" && orden.tecnico_id !== userId) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 })
    }

    // Verificar que la orden fue entregada (normal o sin reparación)
    if (orden.estado !== "ENTREGADO" && orden.estado !== "ENTREGADO_SIN_REPARACION") {
      return NextResponse.json({ error: "La orden no tiene datos de entrega" }, { status: 400 })
    }

    if (!orden.firma_cliente_entrega) {
      return NextResponse.json({ error: "La orden no tiene datos de entrega" }, { status: 400 })
    }

    const esRetiroSinReparacion = orden.estado === "ENTREGADO_SIN_REPARACION"

    // Datos de la organización, su configuración de garantías (términos, 402)
    // y la garantía de la orden. Un retiro sin reparación no lleva garantía.
    const [{ data: org }, configGarantias, { data: garantia, error: garantiaError }] = await Promise.all([
      supabaseAdmin
        .from("organizations")
        .select("nombre, telefono, direccion, ciudad, provincia, codigo_postal, logo_url, moneda, zona_horaria")
        .eq("id", organizationId!)
        .single(),
      leerConfigGarantias(organizationId!),
      esRetiroSinReparacion
        ? Promise.resolve({ data: null, error: null })
        : supabaseAdmin
            .from("garantias")
            // "*": alcance y exclusiones (444) sin depender de que la migración haya corrido.
            .select("*")
            .eq("orden_id", orden.id)
            .eq("organization_id", organizationId!)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
    ])
    // Mejor no entregar el comprobante que entregarlo sin la garantía.
    if (garantiaError) throw garantiaError

    const cliente = orden.clientes as any
    const entregadoPor = orden.users as any
    const tipoDisp = orden.tipos_dispositivo as any

    const pdfBuffer = await generateComprobanteEntregaPDF({
      numeroOrden: orden.numero_orden,
      codigoOrden: orden.codigo_orden,
      fechaIngreso: new Date(orden.fecha_ingreso),
      fechaEntrega: new Date(orden.fecha_entrega),
      cliente: {
        nombre: cliente?.nombre || "Sin nombre",
        telefono: (await puedeVerTelefonoClientes(role, organizationId!)) ? cliente?.telefono || "" : "",
        email: cliente?.email,
      },
      dispositivo: orden.dispositivo,
      tipoDispositivo: getDeviceTypeLabel(orden.tipo_dispositivo, tipoDisp?.nombre),
      marca: orden.marca,
      problemaReportado: orden.problema_reportado,
      diagnostico: orden.diagnostico,
      firmaClienteEntrega: orden.firma_cliente_entrega,
      firmaClienteMime: orden.firma_cliente_entrega_mime || "image/png",
      firmaEncargadoEntrega: orden.firma_encargado_entrega,
      firmaEncargadoMime: orden.firma_encargado_entrega_mime || "image/png",
      entregadoPor: entregadoPor?.nombre || "Usuario",
      notasEntrega: orden.notas_entrega,
      nombreEmpresa: org?.nombre,
      telefonoEmpresa: org?.telefono,
      direccionEmpresa: org?.direccion,
      ciudadEmpresa: org?.ciudad,
      provinciaEmpresa: org?.provincia,
      codigoPostalEmpresa: org?.codigo_postal,
      logoUrl: org?.logo_url,
      moneda: org?.moneda || "ARS",
      zonaHoraria: org?.zona_horaria || "America/Argentina/Buenos_Aires",
      esRetiroSinReparacion,
      garantia: garantia
        ? {
            dias: garantia.dias_validez,
            fechaVencimiento: new Date(garantia.fecha_vencimiento),
            notas: garantia.notas,
          }
        : null,
      terminosGarantia: esRetiroSinReparacion ? null : configGarantias.terminos,
      cobertura: garantia
        ? { alcance: (garantia as any).alcance ?? null, exclusiones: (garantia as any).exclusiones ?? [] }
        : null,
    })

    const codigoDisplay = orden.codigo_orden || `${orden.numero_orden}`
    const pdfPrefix = esRetiroSinReparacion ? "orden-retiro" : "comprobante-entrega"

    return new NextResponse(new Uint8Array(pdfBuffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${pdfPrefix}-${codigoDisplay}.pdf"`,
      },
    })
  } catch (error) {
    console.error("Error generating delivery receipt PDF:", error)
    return NextResponse.json({ error: "Error al generar comprobante" }, { status: 500 })
  }
}

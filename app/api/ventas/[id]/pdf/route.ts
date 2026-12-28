import { NextResponse } from "next/server"
import { requirePosAccess, soloVeSusVentas } from "@/lib/auth-utils"
import { puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { generateVentaPDF, generateVentaTicketPDF } from "@/lib/pdf"
import { formatVenta } from "@/lib/db-utils"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, userId, role } = await requirePosAccess()
    if (error) return error

    const { id } = await params

    // Obtener venta con relaciones
    let query = supabaseAdmin
      .from("ventas")
      .select(`
        *,
        clientes (*),
        users:vendedor_id (id, nombre),
        items_venta (*),
        pagos_venta (*),
        devoluciones_venta (*),
        organizations!inner (
          nombre,
          nombre_mostrar,
          telefono,
          direccion,
          logo_url,
          moneda,
          zona_horaria
        )
      `)
      .eq("id", id)
      .eq("organization_id", organizationId!)

    // Vendedores solo pueden ver sus propias ventas
    if (soloVeSusVentas(role)) {
      query = query.eq("vendedor_id", userId!)
    }

    const { data: venta, error: dbError } = await query.single()

    if (dbError) {
      if (dbError.code === "PGRST116") {
        return NextResponse.json(
          { error: "Venta no encontrada" },
          { status: 404 }
        )
      }
      throw dbError
    }

    // Pagos, saldo, IVA y estado: los mismos que muestra la pantalla de la venta.
    const v = formatVenta(venta)!

    // Preparar datos para el PDF
    const pdfData = {
      numeroVenta: venta.numero_venta,
      fecha: new Date(venta.created_at),
      cliente: {
        nombre: venta.cliente_nombre,
        telefono: (await puedeVerTelefonoClientes(role, organizationId!)) ? venta.cliente_telefono || "" : "",
      },
      vendedor: venta.users?.nombre || "N/A",
      items: venta.items_venta?.map((item: any) => ({
        descripcion: item.descripcion,
        cantidad: item.cantidad,
        precioUnitario: parseFloat(item.precio_unitario),
        subtotal: parseFloat(item.subtotal),
        diasGarantia: item.dias_garantia,
      })) || [],
      subtotal: v.subtotal,
      descuento: v.descuento,
      total: v.total,
      metodoPago: v.metodoPago,
      estado: v.estado,
      ivaRegimen: v.ivaRegimen,
      ivaTasa: v.ivaTasa,
      ivaMonto: v.ivaMonto,
      ivaPorTasa: v.ivaPorTasa,
      redondeoMonto: v.redondeoMonto,
      pagos: v.pagos,
      saldoPendiente: v.saldoPendiente,
      nombreEmpresa: venta.organizations?.nombre_mostrar || venta.organizations?.nombre,
      telefonoEmpresa: venta.organizations?.telefono,
      direccionEmpresa: venta.organizations?.direccion,
      logoUrl: venta.organizations?.logo_url,
      moneda: venta.organizations?.moneda || "ARS",
      zonaHoraria: venta.organizations?.zona_horaria || "America/Argentina/Buenos_Aires",
    }

    // Check format: ticket (58mm/80mm thermal) or standard A4
    const { searchParams } = new URL(request.url)
    const format = searchParams.get("format")
    const ticketWidth = searchParams.get("width") === "80" ? 80 : 58

    // Generar PDF
    const pdfBuffer = format === "ticket"
      ? await generateVentaTicketPDF(pdfData, ticketWidth as 58 | 80)
      : await generateVentaPDF(pdfData)

    // Retornar PDF
    return new NextResponse(new Uint8Array(pdfBuffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="venta-${venta.numero_venta}.pdf"`,
        // Sin guardar: después de un cobro o una anulación tiene que salir el comprobante nuevo.
        "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    console.error("Error generating venta PDF:", error)
    return NextResponse.json(
      { error: "Error al generar PDF de venta" },
      { status: 500 }
    )
  }
}

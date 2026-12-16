import { NextResponse } from "next/server"
import { requirePosAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarPedidoParaVenta } from "@/lib/catalogo/pedido-para-venta"

// GET - Carrito del POS armado con un pedido del catálogo. Las líneas llevan el
// precio que se le pasó al cliente y, como disponible, el stock libre más lo que
// el propio pedido tiene apartado (esa reserva se suelta al vender).
//
// Solo ADMIN, igual que convertir una cotización en venta: abrirlo al vendedor
// es un cambio de permisos que se decide aparte.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error, organizationId, role } = await requirePosAccess()
  if (error) return error
  if (role !== "ADMIN") {
    return NextResponse.json({ error: "Solo un administrador puede cobrar pedidos del catálogo" }, { status: 403 })
  }

  try {
    const { id } = await params
    const resultado = await cargarPedidoParaVenta(organizationId!, id)
    if (!resultado.ok) return NextResponse.json({ error: resultado.error }, { status: resultado.status })
    const { pedido } = resultado

    const invIds = Array.from(new Set(pedido.items.map((i) => i.inventarioId).filter(Boolean))) as string[]
    const inventario = new Map<string, any>()
    const reservaPropia = new Map<string, number>()
    if (invIds.length > 0) {
      const [{ data: filas, error: invError }, { data: reservas, error: resError }] = await Promise.all([
        supabaseAdmin
          .from("inventario")
          .select("id, codigo, nombre, stock, stock_reservado, precio_venta, trackea_series, dias_garantia_default, moneda, deleted_at")
          .eq("organization_id", organizationId!)
          .in("id", invIds),
        supabaseAdmin.rpc("reserva_cotizacion_pendiente", { p_cotizacion_id: pedido.id }),
      ])
      if (invError) throw invError
      if (resError) throw resError
      for (const f of filas ?? []) inventario.set(f.id, f)
      for (const r of (reservas ?? []) as Array<{ inventario_id: string; cantidad: number }>) {
        reservaPropia.set(r.inventario_id, Number(r.cantidad) || 0)
      }
    }

    const lineas = pedido.items.map((item) => {
      const inv = item.inventarioId ? inventario.get(item.inventarioId) : undefined
      if (!inv || inv.deleted_at) {
        // Producto solo del catálogo (o borrado del inventario): línea libre, no mueve stock.
        return {
          inventarioId: null,
          codigo: "",
          nombre: item.descripcion,
          cantidad: item.cantidad,
          precioUnitario: item.precioUnitario,
          stockDisponible: item.cantidad,
          trackeaSeries: false,
          diasGarantiaDefault: null,
          moneda: null,
          precioListaDivisa: null,
        }
      }
      const libre = (Number(inv.stock) || 0) - (Number(inv.stock_reservado) || 0)
      return {
        inventarioId: inv.id,
        codigo: inv.codigo ?? "",
        nombre: item.descripcion,
        cantidad: item.cantidad,
        precioUnitario: item.precioUnitario,
        stockDisponible: Math.max(0, libre + (reservaPropia.get(inv.id) ?? 0)),
        trackeaSeries: inv.trackea_series === true,
        diasGarantiaDefault: inv.dias_garantia_default ?? null,
        // En divisa el servidor cobra el precio de lista a la cotización del día:
        // el POS lo muestra así en vez de prometer el precio del pedido.
        moneda: inv.moneda ?? null,
        precioListaDivisa: inv.moneda ? Number(inv.precio_venta) || 0 : null,
      }
    })

    return NextResponse.json({
      pedido: { id: pedido.id, numero: pedido.numero, estado: pedido.estado },
      cliente: pedido.cliente,
      lineas,
    })
  } catch (err) {
    console.error("Error armando el carrito del pedido:", err)
    return NextResponse.json({ error: "No se pudo cargar el pedido" }, { status: 500 })
  }
}

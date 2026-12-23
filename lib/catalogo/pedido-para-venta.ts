import { supabaseAdmin } from "@/lib/supabase"
import type { DescuentoConfig } from "@/lib/ventas/totales"

/**
 * Un pedido del catálogo que se puede cobrar en el POS: de la org, con origen
 * CATALOGO_PUBLICO, ENVIADA o ACEPTADA, vigente (no reemplazado ni borrado) y
 * sin una venta que siga en pie. Lo usan el carrito del POS y POST /api/ventas,
 * para que los dos digan lo mismo.
 */
export interface PedidoParaVenta {
  id: string
  numero: string
  estado: "ENVIADA" | "ACEPTADA"
  clienteId: string | null
  items: Array<{
    id: string
    descripcion: string
    cantidad: number
    precioUnitario: number
    inventarioId: string | null
    descuento: DescuentoConfig | null
  }>
  descuentoGlobal: DescuentoConfig | null
  /** Cupón que usó el cliente; su importe ya está en `descuentoGlobal`. */
  cuponCodigo: string | null
  cliente: { id: string; nombre: string; telefono: string | null } | null
}

/** Descuento guardado en el presupuesto ('porcentaje' | 'fijo'). El tipo viene con valor 0 por defecto: eso no es un descuento. */
function descuentoGuardado(tipo: unknown, valor: unknown): DescuentoConfig | null {
  const v = Number(valor) || 0
  if (v <= 0) return null
  return { tipo: tipo === "porcentaje" ? "PORCENTAJE" : "MONTO", valor: v }
}

export type ResultadoPedido = { ok: true; pedido: PedidoParaVenta } | { ok: false; status: number; error: string }

export async function cargarPedidoParaVenta(organizationId: string, id: string): Promise<ResultadoPedido> {
  const { data: c, error } = await supabaseAdmin
    .from("cotizaciones")
    .select(
      "id, numero_cotizacion, estado, origen, venta_id, cliente_id, deleted_at, reemplazada_por, descuento_global_tipo, descuento_global_valor, cupon_codigo, clientes (id, nombre, telefono), items_cotizacion (id, descripcion, cantidad, precio_unitario, inventario_id, moneda_origen, descuento_tipo, descuento_valor)",
    )
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle()
  if (error) throw error
  if (!c || c.deleted_at || c.origen !== "CATALOGO_PUBLICO") {
    return { ok: false, status: 404, error: "Pedido no encontrado" }
  }
  if (c.reemplazada_por) {
    return { ok: false, status: 400, error: "Este pedido fue reemplazado por una revisión" }
  }
  if (c.estado !== "ENVIADA" && c.estado !== "ACEPTADA") {
    return { ok: false, status: 400, error: "Este pedido está cancelado" }
  }
  // Multimoneda S7: el POS convierte a la cotización de hoy; un presupuesto conserva la suya. Se
  // cobra convirtiéndolo en venta, que la hereda.
  if (((c as any).items_cotizacion ?? []).some((i: any) => i.moneda_origen)) {
    return {
      ok: false,
      status: 409,
      error: `El pedido ${c.numero_cotizacion} tiene líneas en divisa: cobralo desde Presupuestos con "Convertir a venta", que respeta su cotización.`,
    }
  }
  if (c.venta_id) {
    const { data: venta } = await supabaseAdmin
      .from("ventas")
      .select("numero_venta, estado")
      .eq("id", c.venta_id)
      .eq("organization_id", organizationId)
      .maybeSingle()
    if (venta && venta.estado !== "ANULADA") {
      return { ok: false, status: 409, error: `Este pedido ya se cobró en la venta #${venta.numero_venta}` }
    }
  }

  const cliente = (c as any).clientes
  return {
    ok: true,
    pedido: {
      id: c.id,
      numero: c.numero_cotizacion,
      estado: c.estado,
      clienteId: c.cliente_id ?? null,
      cliente: cliente ? { id: cliente.id, nombre: cliente.nombre, telefono: cliente.telefono ?? null } : null,
      items: ((c as any).items_cotizacion ?? []).map((i: any) => ({
        id: i.id,
        descripcion: i.descripcion,
        cantidad: Number(i.cantidad) || 0,
        precioUnitario: Number(i.precio_unitario) || 0,
        inventarioId: i.inventario_id ?? null,
        descuento: descuentoGuardado(i.descuento_tipo, i.descuento_valor),
      })),
      descuentoGlobal: descuentoGuardado(c.descuento_global_tipo, c.descuento_global_valor),
      cuponCodigo: c.cupon_codigo ?? null,
    },
  }
}

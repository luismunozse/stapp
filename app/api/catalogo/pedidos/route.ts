import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import {
  entraEnFiltro,
  estadoPedido,
  venceReserva,
  RESERVA_HORAS_DEFECTO,
  type FiltroPedidos,
} from "@/lib/catalogo/pedidos"

const FILTROS: FiltroPedidos[] = ["pendientes", "vencidos", "cobrados", "cancelados"]
const LIMITE = 100

// GET - Pedidos del catálogo público (cotizaciones con origen CATALOGO_PUBLICO),
// con el estado que ve el local y cuántos hay nuevos sin atender.
export async function GET(req: Request) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error
  const organizationId = auth.organizationId!

  const url = new URL(req.url)
  const filtroParam = url.searchParams.get("filtro") as FiltroPedidos | null
  const filtro: FiltroPedidos = filtroParam && FILTROS.includes(filtroParam) ? filtroParam : "pendientes"

  try {
    const { data: config } = await supabaseAdmin
      .from("catalogo_config")
      .select("reserva_horas")
      .eq("organization_id", organizationId)
      .maybeSingle()
    const reservaHoras = Number(config?.reserva_horas) || RESERVA_HORAS_DEFECTO
    const ahora = new Date()
    // Un pedido ENVIADA creado antes de `desde` tiene la reserva vencida.
    const desde = new Date(ahora.getTime() - reservaHoras * 3600_000).toISOString()

    // Estado de la base que corresponde a cada filtro. "cobrados" mira venta_id;
    // una venta anulada devuelve el pedido a pendientes (se puede volver a cobrar).
    let query = supabaseAdmin
      .from("cotizaciones")
      .select(
        "id, numero_cotizacion, estado, total, notas, created_at, fecha_aprobacion, venta_id, public_token, cupon_codigo, cliente_id, clientes (id, nombre, telefono, email), items_cotizacion (id, descripcion, cantidad, precio_unitario, inventario_id, catalogo_item_id, variante_etiqueta)",
      )
      .eq("organization_id", organizationId)
      .eq("origen", "CATALOGO_PUBLICO")
      .is("deleted_at", null)
      .is("reemplazada_por", null)
      .order("created_at", { ascending: false })
      .limit(LIMITE)

    if (filtro === "cancelados") query = query.eq("estado", "RECHAZADA")
    else if (filtro === "cobrados") query = query.not("venta_id", "is", null)
    else if (filtro === "vencidos") query = query.eq("estado", "ENVIADA").lte("created_at", desde)
    else query = query.in("estado", ["ENVIADA", "ACEPTADA"])

    const { data: filas, error } = await query
    if (error) throw error

    const ventaIds = (filas ?? []).map((f: any) => f.venta_id).filter(Boolean) as string[]
    const ventas = new Map<string, { numero_venta: number; estado: string }>()
    if (ventaIds.length > 0) {
      const { data: vs, error: ventasError } = await supabaseAdmin
        .from("ventas")
        .select("id, numero_venta, estado")
        .eq("organization_id", organizationId)
        .in("id", ventaIds)
      if (ventasError) throw ventasError
      for (const v of vs ?? []) ventas.set(v.id, { numero_venta: v.numero_venta, estado: v.estado })
    }

    const pedidos = (filas ?? [])
      .map((f: any) => {
        const venta = f.venta_id ? ventas.get(f.venta_id) : undefined
        const estado = estadoPedido(f, { reservaHoras, ventaAnulada: venta?.estado === "ANULADA", ahora })
        return {
          id: f.id,
          numero: f.numero_cotizacion,
          estado,
          total: Number(f.total) || 0,
          notas: f.notas && f.notas !== "Solicitud desde catálogo público" ? f.notas : null,
          creadoAt: f.created_at,
          confirmadoAt: f.fecha_aprobacion,
          reservaVenceAt: f.estado === "ENVIADA" ? venceReserva(f.created_at, reservaHoras).toISOString() : null,
          publicToken: f.public_token,
          cuponCodigo: f.cupon_codigo,
          cliente: f.clientes
            ? { id: f.clientes.id, nombre: f.clientes.nombre, telefono: f.clientes.telefono, email: f.clientes.email }
            : null,
          items: (f.items_cotizacion ?? []).map((i: any) => ({
            id: i.id,
            descripcion: i.descripcion,
            cantidad: i.cantidad,
            precioUnitario: Number(i.precio_unitario) || 0,
            inventarioId: i.inventario_id,
            catalogoItemId: i.catalogo_item_id,
            varianteEtiqueta: i.variante_etiqueta,
          })),
          venta: venta && f.venta_id ? { id: f.venta_id, numero: venta.numero_venta, estado: venta.estado } : null,
        }
      })
      .filter((p) => entraEnFiltro(p.estado, filtro))

    // Contadores: pedidos nuevos (ENVIADA con la reserva vigente, para la pestaña)
    // y vencidos (ENVIADA con la reserva vencida, para su filtro).
    const enviadas = () =>
      supabaseAdmin
        .from("cotizaciones")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("origen", "CATALOGO_PUBLICO")
        .eq("estado", "ENVIADA")
        .is("deleted_at", null)
        .is("reemplazada_por", null)
        .is("venta_id", null)
    const [nuevosRes, vencidosRes] = await Promise.all([enviadas().gt("created_at", desde), enviadas().lte("created_at", desde)])
    if (nuevosRes.error) throw nuevosRes.error
    if (vencidosRes.error) throw vencidosRes.error

    return NextResponse.json({ pedidos, nuevos: nuevosRes.count ?? 0, vencidos: vencidosRes.count ?? 0, reservaHoras })
  } catch (err) {
    console.error("Error listando pedidos del catálogo:", err)
    return NextResponse.json({ error: "No se pudieron cargar los pedidos" }, { status: 500 })
  }
}

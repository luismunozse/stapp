/**
 * Lecturas de "Contar como ingreso solo los servicios" (migración 457): toma lo
 * que ya contó lib/reportes/ingresos-periodo y averigua de qué estaba hecho.
 * No recalcula el total: servicios + repuestos = totalIngresos.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { fetchAllRowsIn } from "@/lib/fetch-all-rows"
import type { IngresosPeriodo } from "@/lib/reportes/ingresos-periodo"
import {
  componerOrden,
  componerVenta,
  repartir,
  repartoVacio,
  sumarReparto,
  type Composicion,
  type ItemDeVenta,
  type OrdenAComponer,
  type Reparto,
} from "@/lib/reportes/clasificacion-ingresos"

/**
 * ¿La organización cuenta solo los servicios? Columna ausente (457 sin correr) = no.
 * Si la lectura falla también: se ve el resumen de siempre, con sus títulos
 * ("Total de ingresos"), que sigue siendo cierto.
 */
export async function cuentaSoloServicios(organizationId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("organizations")
    .select("ingresos_solo_servicios")
    .eq("id", organizationId)
    .single()
  if (error) {
    console.error("No se pudo leer ingresos_solo_servicios:", error)
    return false
  }
  return data?.ingresos_solo_servicios === true
}

export interface IngresosSoloServicios {
  /** Con las notas de crédito restadas, como el total del período. */
  total: Reparto
  /** Por mes, sin las notas de crédito (igual que el gráfico de siempre). */
  porMes: Record<string, Reparto>
  /** Repuestos y productos cobrados en el período que no tienen costo cargado. */
  repuestosSinCosto: number
}

export async function leerIngresosSoloServicios(
  organizationId: string,
  ingresos: Pick<IngresosPeriodo, "facturas" | "ventas" | "cobros" | "notasCredito">,
  mesDe: (fecha: string) => string
): Promise<IngresosSoloServicios> {
  const { facturas, ventas, cobros, notasCredito } = ingresos
  const unicos = (ids: Array<string | null | undefined>) => [...new Set(ids.filter((id): id is string => !!id))]
  // Las notas de crédito pueden ser de una venta u orden de otro período.
  const ordenIds = unicos([...cobros, ...facturas, ...notasCredito].map((f) => f.orden_id))
  const ventaIds = unicos([...ventas.map((v) => v.id), ...notasCredito.map((n) => n.venta_id)])

  const [ordenes, itemsVenta] = await Promise.all([
    fetchAllRowsIn<Omit<OrdenAComponer, "repuestos_orden"> & { id: string; repuestos_orden: any[] | null }>(
      "ordenes_servicio",
      `
        id, presupuesto, costo_final, descuento_cobro,
        servicios_orden (servicio_id, nombre, cantidad, precio_unitario, incluido_en_presupuesto),
        repuestos_orden (
          id, inventario_id, nombre, cantidad, precio_unitario, precio_venta_unitario, incluido_en_presupuesto,
          inventario:inventario_id (nombre)
        ),
        cotizaciones!cotizaciones_orden_id_fkey (
          id, total, estado, deleted_at, reemplazada_por,
          items_cotizacion (*)
        )
      `,
      "id",
      ordenIds,
      (q) => q.eq("organization_id", organizationId)
    ),
    fetchAllRowsIn<ItemDeVenta & { venta_id: string }>(
      "items_venta",
      "id, venta_id, inventario_id, descripcion, cantidad, subtotal, costo_unitario_snapshot",
      "venta_id",
      ventaIds
    ),
  ])

  const porOrden = new Map<string, Composicion>()
  for (const o of ordenes) {
    porOrden.set(
      o.id,
      componerOrden({
        ...o,
        repuestos_orden: (o.repuestos_orden || []).map((r) => ({ ...r, nombre: r.nombre || r.inventario?.nombre || null })),
      })
    )
  }
  const itemsPorVenta = new Map<string, ItemDeVenta[]>()
  for (const i of itemsVenta) {
    const lista = itemsPorVenta.get(i.venta_id)
    if (lista) lista.push(i)
    else itemsPorVenta.set(i.venta_id, [i])
  }
  const porVenta = new Map([...itemsPorVenta].map(([id, items]) => [id, componerVenta(items)] as const))

  const total = repartoVacio()
  const porMes: Record<string, Reparto> = {}
  const sinCosto = new Set<string>()
  const contar = (fecha: string, comp: Composicion | undefined, monto: number, pagado: number) => {
    const r = repartir(comp, monto, pagado)
    sumarReparto(total, r)
    sumarReparto((porMes[mesDe(fecha)] ??= repartoVacio()), r)
    comp?.sinCosto.forEach((id) => sinCosto.add(id))
  }
  const parte = (monto: number, comp: Composicion | undefined) => (comp && comp.total > 0 ? monto / comp.total : 1)

  for (const c of cobros) {
    const comp = porOrden.get(c.orden_id)
    const monto = Number(c.monto || 0)
    // El recargo de la tarjeta no paga una parte mayor de la orden.
    contar(c.created_at, comp, monto, parte(Number(c.monto_original ?? monto), comp))
  }
  for (const f of facturas) {
    const comp = porOrden.get(f.orden_id)
    contar(f.fecha, comp, Number(f.subtotal || f.total || 0), parte(Number(f.total || 0), comp))
  }
  for (const v of ventas) {
    // La venta cuenta entera en el período, cobrada o no: su costo también.
    contar(v.created_at, porVenta.get(v.id), Number(v.iva_neto ?? v.total ?? 0), 1)
  }
  for (const n of notasCredito) {
    const monto = Number(n.monto || 0)
    const comp = n.items?.length
      ? componerVenta(n.items)
      : n.venta_id ? porVenta.get(n.venta_id) : n.orden_id ? porOrden.get(n.orden_id) : undefined
    const r = repartir(comp, monto, parte(monto, comp))
    // De una devolución vuelve el costo de lo que reingresó al stock, no una parte pareja.
    if (n.costoDevuelto !== undefined) r.costoRepuestos = n.costoDevuelto
    sumarReparto(total, r, -1)
  }

  return { total, porMes, repuestosSinCosto: sinCosto.size }
}

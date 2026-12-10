/**
 * Lectura del resultado de consumir_reservas_orden (migración 431) para armar
 * la advertencia que devuelven las rutas de entrega.
 *
 * Desde la 431 la RPC descuenta cada repuesto por separado: si uno no tiene
 * stock, se saltea y vuelve en `itemsPendientes`, y el resto se descuenta igual.
 * La entrega nunca se cancela por esto (el equipo ya se le dio al cliente), así
 * que lo que falta se informa para que alguien ajuste el inventario.
 */

export interface RepuestoSinDescontar {
  repuestoId?: string
  inventarioId?: string
  nombre?: string | null
  cantidad?: number
  stock?: number
  motivo?: string
}

/** Repuestos que la RPC informó como no descontados (vacío si no hay o si la RPC es anterior a la 431). */
export function repuestosSinDescontar(resultado: unknown): RepuestoSinDescontar[] {
  if (!resultado || typeof resultado !== "object") return []
  const pendientes = (resultado as { itemsPendientes?: unknown }).itemsPendientes
  return Array.isArray(pendientes) ? (pendientes as RepuestoSinDescontar[]) : []
}

function describirRepuesto(r: RepuestoSinDescontar): string {
  const nombre = r.nombre?.trim() || "repuesto sin nombre"
  if (r.motivo === "STOCK_INSUFICIENTE" && typeof r.stock === "number" && typeof r.cantidad === "number") {
    return `${nombre} (se usaron ${r.cantidad}, hay ${r.stock} en stock)`
  }
  return typeof r.cantidad === "number" ? `${nombre} (x${r.cantidad})` : nombre
}

/** Texto con los repuestos que quedaron sin descontar, o null si no hay ninguno. */
export function detalleRepuestosSinDescontar(resultado: unknown): string | null {
  const pendientes = repuestosSinDescontar(resultado)
  if (pendientes.length === 0) return null
  return pendientes.map(describirRepuesto).join(", ")
}

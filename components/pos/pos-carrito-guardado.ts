import type { ClaveCobro, DescuentoConfig, PosCartItem } from "./pos-types"
import type { PedidoEnCobro } from "./pos-pedido"

/**
 * El carrito sin cobrar se guarda en la sesión del navegador (se borra al cerrar la pestaña),
 * por organización y usuario: Salir, abrir la caja o recargar no lo pierden.
 */
export interface CarritoGuardado {
  items: PosCartItem[]
  /** Sin el teléfono: no se deja en el navegador. */
  cliente: { id: string | null; nombre: string }
  teniaTelefono: boolean
  descuentoGlobal: DescuentoConfig | null
  descuentoMotivo: string
  pedido: PedidoEnCobro | null
  claveCobro: ClaveCobro | null
}

export function claveDeCarrito(
  usuario: { id?: string | null; organizationId?: string | null } | null | undefined
): string | null {
  return usuario?.id && usuario.organizationId ? `pos_carrito:${usuario.organizationId}:${usuario.id}` : null
}

export function leerCarrito(clave: string): CarritoGuardado | null {
  try {
    const guardado = JSON.parse(sessionStorage.getItem(clave) ?? "null") as CarritoGuardado | null
    return guardado && Array.isArray(guardado.items) && guardado.items.length > 0 ? guardado : null
  } catch {
    return null
  }
}

/** Devuelve false si el navegador no dejó guardar: quien sale tiene que preguntar antes. */
export function guardarCarrito(clave: string, carrito: CarritoGuardado): boolean {
  try {
    sessionStorage.setItem(clave, JSON.stringify(carrito))
    return true
  } catch {
    return false
  }
}

export function borrarCarrito(clave: string) {
  try {
    sessionStorage.removeItem(clave)
  } catch {
    // Sin acceso al almacenamiento tampoco había nada guardado.
  }
}

/**
 * La venta que quedó registrada con esa clave de cobro, o null si no entró. Tira si no se pudo
 * preguntar: en ese caso se vuelve a cobrar con la misma clave y el servidor no la duplica.
 */
export async function ventaRegistradaCon(clave: string): Promise<any | null> {
  const corte = new AbortController()
  const reloj = setTimeout(() => corte.abort(), 8_000)
  try {
    const res = await fetch(`/api/ventas?idempotencyKey=${encodeURIComponent(clave)}`, { signal: corte.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json())?.venta ?? null
  } finally {
    clearTimeout(reloj)
  }
}

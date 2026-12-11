/**
 * Clave de ruta para el contador por IP. En general son los 4 primeros
 * segmentos (/api/x/y). En el catálogo público eso era /api/public/catalogo
 * para TODAS sus rutas: ver el catálogo, contar la vista y mandar el pedido
 * gastaban el mismo cupo de 20/min, y una visita activa se quedaba sin poder
 * pedir. Ahí la clave es la subruta, sin el slug (así repartir pedidos entre
 * catálogos no multiplica el cupo por IP).
 */
export function rutaRateLimit(pathname: string): string {
  const m = pathname.match(/^\/api\/public\/catalogo\/[^/]+(?:\/([^/]+))?/)
  if (m) return `/api/public/catalogo/*/${m[1] ?? ""}`
  return pathname.split("/").slice(0, 4).join("/")
}

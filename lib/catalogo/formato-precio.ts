/**
 * Precio del catálogo público. Sin centavos cuando el monto es entero ($ 12.000)
 * y con dos cuando los tiene (US$ 12,50). Antes todo iba con 0 decimales: un
 * repuesto de US$ 12,50 se mostraba como US$ 13 y el total no coincidía con
 * el presupuesto.
 */
export function formatPrecioCatalogo(n: number, moneda: string | null | undefined): string {
  const conCentavos = Math.round(n * 100) % 100 !== 0
  const digitos = conCentavos ? 2 : 0
  try {
    return new Intl.NumberFormat("es-AR", {
      style: "currency",
      currency: moneda || "ARS",
      minimumFractionDigits: digitos,
      maximumFractionDigits: digitos,
    }).format(n)
  } catch {
    return `$${n.toLocaleString("es-AR", { minimumFractionDigits: digitos, maximumFractionDigits: digitos })}`
  }
}

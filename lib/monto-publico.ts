import { formatCurrencyValue, type CurrencyCode } from "@/lib/currency"

/**
 * Montos que ve el cliente final en el seguimiento y el presupuesto. En dólares
 * `formatCurrencyValue` escribe "$150.00", que en Argentina se lee como pesos:
 * acá va "US$ 150,00".
 */
export function formatMontoPublico(monto: number, moneda: string | null | undefined): string {
  if (moneda === "USD") {
    return new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD" }).format(monto)
  }
  return formatCurrencyValue(monto, (moneda as CurrencyCode) || "ARS")
}

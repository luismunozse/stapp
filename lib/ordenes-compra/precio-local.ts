import { precioALocal, type MonedaCatalogo } from "@/lib/currency/catalogo"
import type { ConfigMoneda } from "@/lib/currency/config-moneda"
import type { ResultadoTipoCambio } from "@/lib/currency/tipo-cambio"

/**
 * Precio con el que un artículo entra a una orden de compra, en moneda local.
 *
 * Las órdenes de compra no tienen moneda: sus precios y su total son moneda
 * local (y así los suman los KPIs de proveedores). El costo de un artículo, en
 * cambio, está en la moneda del artículo. Precargar el costo tal cual metía un
 * "10" de USD 10 como $10.
 *
 * Devuelve null cuando no hay un precio local que precargar (el rol no ve
 * costos, o el artículo está en divisa y no hay configuración o cotización):
 * el llamador deja el precio que ya tenía para que lo complete la persona.
 * Puro, sin I/O: se usa desde componentes cliente.
 */
export function precioOrdenCompraLocal(
  precioCompra: number | null | undefined,
  moneda: MonedaCatalogo | undefined,
  config: ConfigMoneda | undefined,
  tipoCambio: ResultadoTipoCambio | null | undefined
): number | null {
  if (typeof precioCompra !== "number" || !Number.isFinite(precioCompra)) return null
  if (moneda == null) return precioCompra
  if (!config) return null
  return precioALocal(precioCompra, moneda, config, tipoCambio ?? null)
}

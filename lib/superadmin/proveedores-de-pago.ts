import type { PaymentProvider } from "@/types/superadmin"

/** Nombre visible de cada proveedor de cobro, para etiquetas y filtros del panel. */
export const PROVEEDORES_DE_PAGO: Record<PaymentProvider, string> = {
  MERCADOPAGO: "MercadoPago",
  CREEM: "Creem (USD)",
  REBILL: "Rebill (USD)",
  MANUAL: "Manual",
}

export const nombreDeProveedor = (proveedor: string): string =>
  PROVEEDORES_DE_PAGO[proveedor as PaymentProvider] ?? proveedor

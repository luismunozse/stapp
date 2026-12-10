import { describe, it, expect } from "vitest"
import { precioOrdenCompraLocal } from "@/lib/ordenes-compra/precio-local"
import { resolverConfigMoneda } from "@/lib/currency/config-moneda"

// Auditoría 2026-12-09, 3.15: al vincular un artículo en una orden de compra (o
// al armarla desde "Generar OC") el costo se precargaba tal cual, y un artículo
// de USD 10 entraba a la OC con precio $10.

const config = {
  ...resolverConfigMoneda({ multimoneda_habilitada: true, moneda_extranjera: "USD" } as any, "AR"),
  habilitada: true,
  redondeoConversion: 0,
}
const tcOk = { disponible: true, valor: 1200, fuente: "MANUAL", estado: "manual" } as any
const tcNo = { disponible: false, motivo: "sin_cotizacion" } as any

describe("precioOrdenCompraLocal", () => {
  it("un artículo en moneda local pasa tal cual, sin necesitar configuración", () => {
    expect(precioOrdenCompraLocal(500, null, undefined, undefined)).toBe(500)
    expect(precioOrdenCompraLocal(500, undefined, undefined, undefined)).toBe(500)
    expect(precioOrdenCompraLocal(0, null, config, tcOk)).toBe(0)
  })

  it("un artículo en USD se pasa a la cotización: USD 10 a 1200 = 12000", () => {
    expect(precioOrdenCompraLocal(10, "USD", config, tcOk)).toBe(12000)
  })

  it("sin cotización no hay precio que precargar (null), nunca el número en divisa", () => {
    expect(precioOrdenCompraLocal(10, "USD", config, tcNo)).toBeNull()
    expect(precioOrdenCompraLocal(10, "USD", config, undefined)).toBeNull()
    expect(precioOrdenCompraLocal(10, "USD", config, null)).toBeNull()
  })

  it("si la configuración todavía no cargó tampoco precarga", () => {
    expect(precioOrdenCompraLocal(10, "USD", undefined, tcOk)).toBeNull()
  })

  it("una divisa que no es la de la organización no tiene equivalente", () => {
    expect(precioOrdenCompraLocal(10, "EUR", config, tcOk)).toBeNull()
  })

  it("el rol que no ve costos (precio null) no precarga nada", () => {
    expect(precioOrdenCompraLocal(null, null, config, tcOk)).toBeNull()
    expect(precioOrdenCompraLocal(undefined, "USD", config, tcOk)).toBeNull()
    expect(precioOrdenCompraLocal(Number.NaN, null, config, tcOk)).toBeNull()
  })
})

import { describe, it, expect } from "vitest"
import { lineasIva } from "@/lib/ventas/lineas-iva"
import { computeVentaTotals, type PosCartItem } from "@/components/pos/pos-types"

const item = (precio: number, ivaTasa?: number | null): PosCartItem => ({
  lineId: `l${precio}`,
  inventarioId: null,
  codigo: "",
  nombre: "x",
  precioUnitario: precio,
  cantidad: 1,
  stockDisponible: 9,
  diasGarantia: 0,
  trackeaSeries: false,
  serieIds: [],
  ivaTasa,
})

describe("lineasIva", () => {
  it("una tasa: una fila con el formato de siempre", () => {
    expect(lineasIva([{ tasa: 21, base: 100, neto: 100, iva: 21 }])).toEqual([{ label: "IVA (21%)", monto: 21 }])
  })

  it("dos tasas: dos filas, 21 antes que 10,5, con coma decimal", () => {
    expect(
      lineasIva([
        { tasa: 21, base: 100, neto: 100, iva: 21 },
        { tasa: 10.5, base: 100, neto: 100, iva: 10.5 },
      ])
    ).toEqual([
      { label: "IVA (21%)", monto: 21 },
      { label: "IVA (10,5%)", monto: 10.5 },
    ])
  })

  it("omite los grupos con IVA 0", () => {
    expect(lineasIva([{ tasa: 21, base: 100, neto: 100, iva: 0 }])).toEqual([])
  })
})

describe("computeVentaTotals con tasa por línea", () => {
  const fiscal = { regimen: "ADITIVO" as const, tasa: 21, redondeoEfectivo: 0 }

  it("usa ivaTasa ?? fiscal.tasa", () => {
    const t = computeVentaTotals([item(100, 10.5), item(100, null), item(100)], null, fiscal)
    expect(t.porTasa.map((g) => [g.tasa, g.iva])).toEqual([
      [21, 42],
      [10.5, 10.5],
    ])
    expect(t.iva).toBe(52.5)
  })
})

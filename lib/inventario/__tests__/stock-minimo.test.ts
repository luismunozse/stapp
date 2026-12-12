import { describe, expect, it } from "vitest"
import { agruparPorValor, cambiosDeMinimo, contarBajoStock, type SugerenciaMinimo } from "../stock-minimo"

function it_(id: string, stock: number, stockMinimo: number | null, consumo: number, sugerido: number): SugerenciaMinimo {
  return { id, codigo: null, nombre: id, stock, stockMinimo, consumo, leadTimeDias: 7, sugerido }
}

const items = [
  it_("vendido", 3, null, 40, 4), // se usa: mínimo 4
  it_("quieto", 2, null, 0, 0), // sin consumo
  it_("propio", 1, 3, 10, 1), // mínimo cargado a mano
  it_("igual", 5, 2, 9, 2), // ya tiene el sugerido
  it_("agotado", 0, null, 0, 0),
]

describe("cambiosDeMinimo", () => {
  it("por defecto no toca los mínimos propios", () => {
    expect(cambiosDeMinimo(items, { incluirSinConsumo: true, reemplazarPropios: false })).toEqual([
      { id: "vendido", stockMinimo: 4 },
      { id: "quieto", stockMinimo: 0 },
      { id: "agotado", stockMinimo: 0 },
    ])
  })

  it("sin incluir los que no se consumen", () => {
    expect(cambiosDeMinimo(items, { incluirSinConsumo: false, reemplazarPropios: false })).toEqual([
      { id: "vendido", stockMinimo: 4 },
    ])
  })

  it("reemplaza los propios si se pide, pero no los que ya coinciden", () => {
    const ids = cambiosDeMinimo(items, { incluirSinConsumo: false, reemplazarPropios: true }).map((c) => c.id)
    expect(ids).toEqual(["vendido", "propio"])
  })
})

describe("contarBajoStock", () => {
  it("usa el mínimo propio o el general, y no cuenta los agotados", () => {
    // vendido 3<=5, quieto 2<=5, propio 1<=3, igual 5>2, agotado va a "sin stock"
    expect(contarBajoStock(items, 5)).toBe(3)
  })

  it("aplica los cambios propuestos", () => {
    const cambios = cambiosDeMinimo(items, { incluirSinConsumo: true, reemplazarPropios: false })
    // vendido 3<=4, quieto 2>0, propio 1<=3
    expect(contarBajoStock(items, 5, cambios)).toBe(2)
  })
})

describe("agruparPorValor", () => {
  it("junta los ids que reciben el mismo mínimo", () => {
    const grupos = agruparPorValor([
      { id: "a", stockMinimo: 0 },
      { id: "b", stockMinimo: 2 },
      { id: "c", stockMinimo: 0 },
    ])
    expect(grupos.get(0)).toEqual(["a", "c"])
    expect(grupos.get(2)).toEqual(["b"])
  })
})

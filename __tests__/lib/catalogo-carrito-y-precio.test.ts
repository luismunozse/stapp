import { describe, it, expect } from "vitest"
import { sincronizarCarrito } from "@/components/catalogo-public/use-cart"
import { vigentesDelCatalogo } from "@/components/catalogo-public/use-sincronizar-carrito"
import { formatPrecioCatalogo } from "@/lib/catalogo/formato-precio"

const enCarrito = [
  { id: "a", nombre: "Funda", precio: 1000, cantidad: 2, stock_disponible: 10 },
  { id: "b", nombre: "Remera", precio: 5000, cantidad: 3, stock_disponible: null, varianteId: "v1", varianteEtiqueta: "M" },
  { id: "c", nombre: "Cable", precio: 800, cantidad: 1, stock_disponible: null },
]

describe("sincronizarCarrito — el carrito guardado toma el precio y el stock de hoy", () => {
  const vigentes = vigentesDelCatalogo([
    { id: "a", precio: 1200, stock_disponible: 10 },
    { id: "b", precio: 5000, stock_disponible: null, variantes: [{ id: "v1", precio: null, stock: 1 }] },
    // "c" ya no está en el catálogo
  ])

  it("actualiza precio, baja la cantidad al stock y saca lo que ya no se vende", () => {
    const { items, cambios } = sincronizarCarrito(enCarrito, vigentes)
    expect(items).toEqual([
      { ...enCarrito[0], precio: 1200 },
      { ...enCarrito[1], cantidad: 1, stock_disponible: 1 },
    ])
    expect(cambios).toBe(3)
  })

  it("sin cambios devuelve el mismo carrito", () => {
    const igual = vigentesDelCatalogo([{ id: "a", precio: 1000, stock_disponible: 10 }])
    const prev = [enCarrito[0]]
    expect(sincronizarCarrito(prev, igual)).toEqual({ items: prev, cambios: 0 })
    expect(sincronizarCarrito(prev, igual).items).toBe(prev)
  })

  it("saca lo que quedó sin precio o sin stock", () => {
    const v = vigentesDelCatalogo([{ id: "a", precio: null, stock_disponible: 10 }])
    expect(sincronizarCarrito([enCarrito[0]], v).items).toEqual([])
    const v2 = vigentesDelCatalogo([{ id: "a", precio: 1000, stock_disponible: 0 }])
    expect(sincronizarCarrito([enCarrito[0]], v2).items).toEqual([])
  })
})

describe("formatPrecioCatalogo", () => {
  it("sin centavos cuando el monto es entero", () => {
    expect(formatPrecioCatalogo(12000, "ARS")).toMatch(/12\.000$/)
    expect(formatPrecioCatalogo(12, "USD")).not.toMatch(/,/)
  })
  it("con dos decimales cuando los tiene (antes US$ 12,50 se mostraba como 13)", () => {
    expect(formatPrecioCatalogo(12.5, "USD")).toMatch(/12,50$/)
    expect(formatPrecioCatalogo(0.1 + 0.2, "EUR")).toMatch(/0,30$/)
  })
})

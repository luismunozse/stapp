import { describe, it, expect, beforeEach } from "vitest"
import { renderHook, act, waitFor } from "@testing-library/react"
import { useCart } from "@/components/catalogo-public/use-cart"

const funda = { id: "i1", nombre: "Funda", precio: 1000, stock_disponible: 5 }

describe("useCart — la cantidad elegida llega al carrito", () => {
  beforeEach(() => localStorage.clear())

  it("agregar con cantidad 3 deja 3, no 1", async () => {
    const { result } = renderHook(() => useCart("mi-taller"))
    await waitFor(() => expect(result.current.hydrated).toBe(true))
    act(() => result.current.add(funda, 3))
    expect(result.current.items[0].cantidad).toBe(3)
  })

  it("un ítem que ya trae su cantidad (el del detalle de producto) entra con esa cantidad", async () => {
    const { result } = renderHook(() => useCart("mi-taller"))
    await waitFor(() => expect(result.current.hydrated).toBe(true))
    act(() => result.current.add({ ...funda, cantidad: 3 }))
    expect(result.current.items[0].cantidad).toBe(3)
  })

  it("un producto nuevo no entra con más unidades que su stock", async () => {
    const { result } = renderHook(() => useCart("mi-taller"))
    await waitFor(() => expect(result.current.hydrated).toBe(true))
    act(() => result.current.add(funda, 8))
    expect(result.current.items[0].cantidad).toBe(5)
  })

  it("sumar a uno que ya estaba respeta el stock", async () => {
    const { result } = renderHook(() => useCart("mi-taller"))
    await waitFor(() => expect(result.current.hydrated).toBe(true))
    act(() => result.current.add(funda, 4))
    act(() => result.current.add(funda, 4))
    expect(result.current.items[0].cantidad).toBe(5)
  })
})

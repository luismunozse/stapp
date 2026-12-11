import { describe, it, expect, beforeEach } from "vitest"
import { renderHook, act, waitFor } from "@testing-library/react"
import { useCart } from "@/components/catalogo-public/use-cart"

const funda = { id: "i1", nombre: "Funda", precio: 1000, stock_disponible: 100 }

describe("useCart — tope de unidades por producto del catálogo (436)", () => {
  beforeEach(() => localStorage.clear())

  it("agregar no pasa del tope aunque haya más stock", async () => {
    const { result } = renderHook(() => useCart("mi-taller", 5))
    await waitFor(() => expect(result.current.hydrated).toBe(true))
    act(() => result.current.add(funda, 8))
    expect(result.current.items[0].cantidad).toBe(5)
    act(() => result.current.add(funda, 2))
    expect(result.current.items[0].cantidad).toBe(5)
  })

  it("cambiar la cantidad tampoco", async () => {
    const { result } = renderHook(() => useCart("mi-taller", 5))
    await waitFor(() => expect(result.current.hydrated).toBe(true))
    act(() => result.current.add(funda, 1))
    act(() => result.current.setCantidad(result.current.cartKey(result.current.items[0]), 50))
    expect(result.current.items[0].cantidad).toBe(5)
  })

  it("si el stock es menor que el tope, manda el stock", async () => {
    const { result } = renderHook(() => useCart("mi-taller", 5))
    await waitFor(() => expect(result.current.hydrated).toBe(true))
    act(() => result.current.add({ ...funda, stock_disponible: 2 }, 4))
    expect(result.current.items[0].cantidad).toBe(2)
  })
})

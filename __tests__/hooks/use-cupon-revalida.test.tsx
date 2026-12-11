import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { renderHook, act, waitFor } from "@testing-library/react"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { useCupon } from "@/components/catalogo-public/use-cupon"

/** Cupón del 20% con compra mínima de 5000, como lo calcula el servidor. */
function mockValidar() {
  const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
    const { codigo, subtotal } = JSON.parse(String(init.body))
    if (subtotal < 5000) {
      return Promise.resolve({
        ok: false,
        status: 400,
        json: async () => ({ ok: false, error: "Compra mínima $5000" }),
      })
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, codigo, descuento_aplicado: subtotal * 0.2 }),
    })
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

describe("useCupon — el descuento sigue al carrito", () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  async function aplicarCon(subtotalInicial: number) {
    const hook = renderHook(({ subtotal }) => useCupon("mi-taller", () => subtotal), {
      initialProps: { subtotal: subtotalInicial },
    })
    act(() => hook.result.current.setInput("promo20"))
    await act(async () => {
      await hook.result.current.aplicar()
    })
    return hook
  }

  it("al cambiar el total recalcula el descuento (antes quedaba congelado)", async () => {
    mockValidar()
    const hook = await aplicarCon(10000)
    expect(hook.result.current.aplicado).toEqual({ codigo: "PROMO20", descuento: 2000, subtotal: 10000 })

    hook.rerender({ subtotal: 6000 })

    await waitFor(() =>
      expect(hook.result.current.aplicado).toEqual({ codigo: "PROMO20", descuento: 1200, subtotal: 6000 }),
    )
  })

  it("si el carrito nuevo ya no cumple las condiciones quita el cupón y dice por qué", async () => {
    mockValidar()
    const hook = await aplicarCon(10000)

    hook.rerender({ subtotal: 1000 })

    await waitFor(() => expect(hook.result.current.aplicado).toBeNull())
    expect(hook.result.current.error).toBe("Compra mínima $5000")
  })

  // Un error pasajero no quita el cupón (se manda con el pedido y el servidor
  // lo calcula), pero el descuento viejo tampoco vale: queda atado al subtotal
  // anterior y el carrito solo descuenta cuando el subtotal coincide.
  it("si no se puede revalidar no deja el descuento viejo, pero conserva el código", async () => {
    const fetchMock = mockValidar()
    const hook = await aplicarCon(10000)
    fetchMock.mockRejectedValueOnce(new Error("sin red"))

    hook.rerender({ subtotal: 8000 })

    await waitFor(() => expect(hook.result.current.error).toMatch(/se aplica al enviar/i))
    expect(hook.result.current.aplicado?.codigo).toBe("PROMO20")
    expect(hook.result.current.aplicado?.subtotal).toBe(10000)
  })

  it("un 429 al revalidar no quita el cupón", async () => {
    const fetchMock = mockValidar()
    const hook = await aplicarCon(10000)
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "x" }), { status: 429 }))

    hook.rerender({ subtotal: 8000 })

    await waitFor(() => expect(hook.result.current.error).toMatch(/se aplica al enviar/i))
    expect(hook.result.current.aplicado?.codigo).toBe("PROMO20")
  })

  it("un cupón que ya no aplica sí se quita", async () => {
    const fetchMock = mockValidar()
    const hook = await aplicarCon(10000)
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "Compra mínima $9000" }), { status: 400 }))

    hook.rerender({ subtotal: 8000 })

    await waitFor(() => expect(hook.result.current.aplicado).toBeNull())
    expect(hook.result.current.error).toMatch(/mínima/)
  })

  it("sin cambios en el total no vuelve a consultar", async () => {
    const fetchMock = mockValidar()
    const hook = await aplicarCon(10000)

    hook.rerender({ subtotal: 10000 })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

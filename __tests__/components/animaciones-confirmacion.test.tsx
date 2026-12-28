import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { EstadoOrdenAnimado } from "@/components/ordenes/estado-orden-animado"
import { CobrarOrdenDialog } from "@/components/ordenes/cobrar-orden-dialog"

const { success, offlineFetch, showError, showInfo } = vi.hoisted(() => ({
  success: vi.fn(), offlineFetch: vi.fn(), showError: vi.fn(), showInfo: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: { success } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } } }) }))
vi.mock("@/contexts/currency-context", () => ({ useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }) }))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ showError, showInfo }) }))
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => ({ offlineFetch }) }))

describe("EstadoOrdenAnimado", () => {
  const animada = (c: HTMLElement) => c.querySelector(".estado-cambio") !== null

  it("al abrir una orden ya entregada no anima ni festeja", () => {
    const { container } = render(<EstadoOrdenAnimado estado="ENTREGADO" />)
    expect(animada(container)).toBe(false)
    expect(screen.queryByTestId("festejo-entrega")).toBeNull()
  })

  it("al cambiar de estado anima; festeja solo al entregar", () => {
    const { container, rerender } = render(<EstadoOrdenAnimado estado="EN_REPARACION" />)
    rerender(<EstadoOrdenAnimado estado="REPARADO" />)
    expect(animada(container)).toBe(true)
    expect(screen.queryByTestId("festejo-entrega")).toBeNull()
    rerender(<EstadoOrdenAnimado estado="ENTREGADO" />)
    expect(screen.getByTestId("festejo-entrega")).toHaveAttribute("aria-hidden", "true")
  })

  it("refrescar con el mismo estado no repite la animación", () => {
    const { container, rerender } = render(<EstadoOrdenAnimado estado="REPARADO" />)
    rerender(<EstadoOrdenAnimado estado="ENTREGADO" />)
    const nodo = container.querySelector(".estado-cambio")
    rerender(<EstadoOrdenAnimado estado="ENTREGADO" />)
    expect(container.querySelector(".estado-cambio")).toBe(nodo)
  })
})

describe("Aviso al cobrar una orden", () => {
  const vibrate = vi.fn()
  afterEach(() => { delete (navigator as { vibrate?: unknown }).vibrate })
  const orden = { id: "o1", numeroOrden: 1, costoFinal: 1000, totalCobrado: 0, estadoCobro: "PENDIENTE", descuentoCobro: 0, clienteId: null }
  const cobrar = async () => {
    const onSuccess = vi.fn()
    render(<CobrarOrdenDialog open onOpenChange={() => {}} orden={orden} onSuccess={onSuccess} />)
    const botones = screen.getAllByRole("button", { name: /cobr/i })
    fireEvent.click(botones[botones.length - 1])
    await waitFor(() => expect(offlineFetch).toHaveBeenCalled())
    return onSuccess
  }
  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }))
  })

  it("avisa cuando el cobro quedó registrado", async () => {
    offlineFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
    const onSuccess = await cobrar()
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(success).toHaveBeenCalledWith("Cobro registrado")
    expect(vibrate).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["si el servidor lo rechaza", { ok: false, status: 400, json: async () => ({ error: "no" }) }, showError],
    ["si quedó guardado sin conexión", { ok: true, status: 202, json: async () => ({}) }, showInfo],
  ])("no dice que se registró %s", async (_n, respuesta, aviso) => {
    offlineFetch.mockResolvedValue(respuesta)
    await cobrar()
    await waitFor(() => expect(aviso).toHaveBeenCalled())
    expect(success).not.toHaveBeenCalled()
    expect(vibrate).not.toHaveBeenCalled()
  })
})

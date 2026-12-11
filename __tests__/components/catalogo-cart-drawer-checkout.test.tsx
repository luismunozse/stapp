import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
import { toast } from "sonner"

import { CartDrawer } from "@/components/catalogo-public/cart-drawer"

function renderDrawer() {
  render(
    <CartDrawer
      open
      onClose={vi.fn()}
      cart={{
        items: [{ id: "i1", nombre: "Funda", precio: 1500, cantidad: 1, stock_disponible: null }],
        total: 1500,
        count: 1,
        cartKey: (i: { id: string }) => i.id,
        setCantidad: vi.fn(),
        remove: vi.fn(),
        clear: vi.fn(),
      } as never}
      slug="taller"
      titulo="Taller Sur"
      formatPrecio={(n) => `$${n}`}
      brandColor="#2563eb"
      recibePedidos
      whatsapp="5491112345678"
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: /continuar/i }))
}

function completar() {
  fireEvent.change(document.getElementById("nombre") as HTMLElement, { target: { value: "Ana" } })
  fireEvent.change(document.getElementById("telefono") as HTMLElement, { target: { value: "1122334455" } })
  fireEvent.click(screen.getByRole("checkbox"))
}

describe("CartDrawer — checkout de pedidos registrados", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.mocked(toast.success).mockClear()
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("dice qué falta mientras el botón está desactivado", () => {
    renderDrawer()
    expect(screen.getByRole("button", { name: /enviar solicitud/i })).toBeDisabled()
    expect(screen.getByText(/falta tu nombre, tu teléfono y aceptar el uso de tus datos/i)).toBeInTheDocument()

    fireEvent.change(document.getElementById("nombre") as HTMLElement, { target: { value: "Ana" } })
    expect(screen.getByText(/falta tu teléfono y aceptar el uso de tus datos/i)).toBeInTheDocument()

    fireEvent.change(document.getElementById("telefono") as HTMLElement, { target: { value: "11223344" } })
    fireEvent.click(screen.getByRole("checkbox"))
    expect(screen.queryByText(/para enviar falta/i)).toBeNull()
    expect(screen.getByRole("button", { name: /enviar solicitud/i })).toBeEnabled()
  })

  it("si el navegador bloquea WhatsApp (iOS), el aviso trae el botón para abrirlo", async () => {
    vi.spyOn(window, "open").mockImplementation(() => null)
    fetchMock.mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ url: "/cotizacion/t", whatsappTallerUrl: "https://wa.me/549111?text=hola" }),
    })
    renderDrawer()
    completar()
    fireEvent.click(screen.getByRole("button", { name: /enviar solicitud/i }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const [mensaje, opciones] = vi.mocked(toast.success).mock.calls[0] as [string, { action?: { label: string } }]
    expect(mensaje).toMatch(/avisale al taller/i)
    expect(opciones.action?.label).toMatch(/whatsapp/i)
  })

  it("si WhatsApp se abrió, aviso simple", async () => {
    vi.spyOn(window, "open").mockImplementation(() => ({ opener: {} }) as unknown as Window)
    fetchMock.mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ url: "/cotizacion/t", whatsappTallerUrl: "https://wa.me/549111?text=hola" }),
    })
    renderDrawer()
    completar()
    fireEvent.click(screen.getByRole("button", { name: /enviar solicitud/i }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("¡Solicitud enviada!"))
  })
})

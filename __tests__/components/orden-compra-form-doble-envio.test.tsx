import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { OrdenCompraForm } from "@/components/ordenes-compra/orden-compra-form"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), confirm: vi.fn() }),
}))
vi.mock("@/components/ordenes-compra/inventario-picker", () => ({ InventarioPicker: () => null }))

describe("OrdenCompraForm — doble envío", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("dos clics seguidos en 'Crear OC' crean una sola orden", async () => {
    let terminar: (r: unknown) => void = () => {}
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "POST") return new Promise((resolve) => { terminar = resolve })
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) })
    })
    vi.stubGlobal("fetch", fetchMock)
    const onCreated = vi.fn()

    render(
      <OrdenCompraForm
        onClose={vi.fn()}
        onCreated={onCreated}
        initialItems={[{ tempId: "t1", descripcion: "Pantalla", cantidadPedida: 1, precioUnitario: 100 }]}
      />
    )

    const boton = screen.getByRole("button", { name: "Crear OC" })
    // Dos clics en el mismo tick: el botón todavía no se re-renderizó deshabilitado.
    fireEvent.click(boton)
    fireEvent.click(boton)

    await waitFor(() => expect(fetchMock.mock.calls.filter(([, i]) => i?.method === "POST")).toHaveLength(1))
    terminar({ ok: true, status: 201, json: async () => ({ id: "oc1" }) })
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls.filter(([, i]) => i?.method === "POST")).toHaveLength(1)
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, fireEvent } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    pais: "AR",
    timezone: "America/Argentina/Buenos_Aires",
  }),
  useTerminologia: () => (key: string) => key,
}))

// El selector de orden real busca por API: acá alcanza con un botón que elige
// una orden de un cliente empresa con sector.
vi.mock("@/components/cotizaciones/orden-selector", () => ({
  OrdenSelector: ({ onChange }: { onChange: (id: string | null, orden: unknown) => void }) => (
    <button
      type="button"
      onClick={() =>
        onChange("orden-1", {
          id: "orden-1",
          clienteId: "cli-1",
          sectorId: "sec-1",
          cliente: { tipoCliente: "EMPRESA", razonSocial: "ACME SA" },
        })
      }
    >
      elegir orden
    </button>
  ),
}))

vi.mock("@/components/cotizaciones/cliente-selector", () => ({ ClienteSelector: () => null }))

vi.mock("@/components/cotizaciones/item-row", () => ({
  calcItemNeto: (item: { cantidad: number; precioUnitario: number }) => item.cantidad * item.precioUnitario,
  ItemRow: ({ index, onUpdate }: { index: number; onUpdate: (i: number, campo: string, v: string | number) => void }) => (
    <>
      <button
        type="button"
        onClick={() => {
          onUpdate(index, "descripcion", "Cambio de pantalla")
          onUpdate(index, "precioUnitario", 1000)
        }}
      >
        completar ítem
      </button>
      <button type="button" onClick={() => onUpdate(index, "inventarioId", "inv-9")}>elegir otro producto</button>
    </>
  ),
}))

import { CotizacionForm } from "@/components/cotizaciones/cotizacion-form"

const fetchMock = vi.fn((url: string, _init?: RequestInit) =>
  Promise.resolve({
    ok: true,
    json: async () => {
      const u = String(url)
      if (u.includes("/api/configuracion")) return { ivaPorcentaje: 0, cotizacionValidezDias: 15 }
      if (u.includes("/sectores")) return [{ id: "sec-1", nombre: "Contaduría" }]
      return {}
    },
  } as Response),
)

const postCalls = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")

describe("CotizacionForm — sector de la orden y 'hoy' de la organización", () => {
  beforeEach(() => {
    fetchMock.mockClear()
    vi.stubGlobal("fetch", fetchMock)
    vi.useFakeTimers({ toFake: ["Date"] })
    // 22:00 del 9/12 en Argentina = 01:00 UTC del 10/12.
    vi.setSystemTime(new Date("2026-12-10T01:00:00.000Z"))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("una cotización creada desde una orden conserva el sector y vence contando desde el día local", async () => {
    render(
      <ModalProvider>
        <CotizacionForm onClose={vi.fn()} onSuccess={vi.fn()} />
      </ModalProvider>,
    )

    fireEvent.click(screen.getByRole("button", { name: "elegir orden" }))
    fireEvent.click(screen.getByRole("button", { name: "completar ítem" }))
    // El efecto que carga los sectores del cliente corre después de elegir la orden.
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/clientes/cli-1/sectores"))).toBe(true),
    )
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/configuracion"))).toBe(true),
    )

    fireEvent.click(screen.getByRole("button", { name: /Crear|Guardar/ }))

    await waitFor(() => expect(postCalls()).toHaveLength(1))
    const payload = JSON.parse(String(postCalls()[0][1]!.body))
    expect(payload.ordenId).toBe("orden-1")
    expect(payload.sectorId).toBe("sec-1")
    // 9/12 (día local) + 15 días = 24/12; con el día UTC daba 25/12.
    expect(payload.fechaVencimiento).toBe("2026-12-24")
  })

  it("cambiar el producto de una línea que vino de un repuesto deja de marcar ese repuesto", async () => {
    render(
      <ModalProvider>
        <CotizacionForm
          ordenId="orden-1"
          initialData={{ id: "", items: [{ descripcion: "Pantalla", cantidad: 1, precioUnitario: 1000, subtotal: 1000, repuestoOrdenId: "r1" } as any] }}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </ModalProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "elegir otro producto" }))
    fireEvent.click(screen.getByRole("button", { name: /Crear presupuesto/ }))
    await waitFor(() => expect(postCalls()).toHaveLength(1))
    const [linea] = JSON.parse(String(postCalls()[0][1]!.body)).items
    expect(linea.inventarioId).toBe("inv-9")
    expect(linea).not.toHaveProperty("repuestoOrdenId")
  })
})

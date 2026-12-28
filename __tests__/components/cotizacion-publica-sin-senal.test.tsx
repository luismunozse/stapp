/** Sin señal, el enlace del presupuesto decía "ya no existe": el cliente lo daba por perdido. */
import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"

vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => null }))

import { CotizacionPublica } from "@/components/cotizaciones/cotizacion-publica"

const PRESUPUESTO = {
  id: "c1", numeroCotizacion: "P-12", estado: "ENVIADA", tipo: "ORDEN", fechaVencimiento: null, notas: null, subtotal: 1000, iva: 0,
  total: 1000, createdAt: "2026-12-20T12:00:00Z", firmaAprobacion: null, firmaMime: null, fechaAprobacion: null, moneda: "ARS",
  zonaHoraria: "America/Argentina/Buenos_Aires", cliente: { nombre: "Ana" }, orden: null,
  organizacion: { nombre: "Taller", telefono: null, direccion: null, logoUrl: null },
  items: [{ id: "i1", descripcion: "Pantalla", cantidad: 1, precioUnitario: 1000, subtotal: 1000 }],
}
const responde = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body })

describe("Presupuesto del cliente: cuando no carga", () => {
  it.each([
    ["sin señal", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["con el servidor caído", () => Promise.resolve(responde(500))],
  ])("%s ofrece reintentar, y al volver muestra el presupuesto", async (_caso, falla) => {
    const pedir = vi.fn().mockImplementationOnce(falla).mockResolvedValue(responde(200, PRESUPUESTO))
    vi.stubGlobal("fetch", pedir)
    render(<CotizacionPublica token="tok" />)

    expect(await screen.findByText("No pudimos cargar el presupuesto")).toBeInTheDocument()
    expect(screen.queryByText(/ya no existe/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Reintentar/ }))
    expect((await screen.findAllByText(/P-12/)).length).toBeGreaterThan(0)
  })

  it.each([400, 404, 410])("con un enlace inválido (%i) no invita a reintentar", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(responde(status)))
    render(<CotizacionPublica token="tok" />)
    expect(await screen.findByText("Presupuesto no encontrado")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Reintentar/ })).not.toBeInTheDocument()
  })
})

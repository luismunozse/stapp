import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

const mockFetch = vi.fn()
global.fetch = mockFetch as unknown as typeof fetch

describe("ConfiguracionForm: contar como ingreso solo los servicios", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url.includes("/configuracion/ingresos") ? { soloServicios: false } : { nombreEmpresa: "Taller", pais: "AR", moneda: "ARS", ivaRegimen: "EXENTO" }),
    }))
  })
  const puts = () => mockFetch.mock.calls.filter(([u, o]) => u === "/api/configuracion/ingresos" && o?.method === "PUT")

  it("arranca apagada y se guarda en su propia ruta", async () => {
    const { ConfiguracionForm } = await import("@/components/configuracion/configuracion-form")
    render(<ModalProvider><ConfiguracionForm initialTab="empresa" /></ModalProvider>)
    const interruptor = await screen.findByLabelText("Contar como ingreso solo los servicios")
    expect(interruptor).not.toBeChecked()
    fireEvent.click(interruptor)
    fireEvent.click(screen.getByRole("button", { name: /Guardar Cambios/i }))
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect(JSON.parse(puts()[0][1].body)).toEqual({ soloServicios: true })
  })
})

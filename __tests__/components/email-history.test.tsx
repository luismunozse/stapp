/**
 * Historial de correos manuales: si la consulta falla no puede decir que está
 * vacío. Así estuvo meses sin que nadie notara que no se guardaba nada.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ timezone: "America/Argentina/Buenos_Aires" }),
}))

import { EmailHistory } from "@/components/emails/email-history"

const respuesta = (ok: boolean, body: unknown) => ({ ok, status: ok ? 200 : 500, json: async () => body })
const fetchMock = vi.fn()

describe("EmailHistory", () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("si falla lo dice, y al reintentar muestra los correos", async () => {
    fetchMock.mockResolvedValueOnce(respuesta(false, { error: "x" }))
    render(<EmailHistory />)

    expect(await screen.findByRole("alert")).toHaveTextContent("No pudimos cargar el historial")
    expect(screen.queryByText(/No hay emails enviados/)).toBeNull()

    fetchMock.mockResolvedValueOnce(
      respuesta(true, {
        total: 1,
        emails: [{
          id: "e1", destinatario_email: "a@example.com", destinatario_nombre: "Ana", destinatario_tipo: "CLIENTE",
          asunto: "Tu equipo", contenido: "Hola", estado: "ENVIADO", error_message: null, created_at: "2026-12-24T12:00:00Z",
        }],
      })
    )
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))

    expect(await screen.findByText("Ana")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("sin correos muestra el estado vacío", async () => {
    fetchMock.mockResolvedValueOnce(respuesta(true, { total: 0, emails: [] }))
    render(<EmailHistory />)
    expect(await screen.findByText(/No hay emails enviados/)).toBeInTheDocument()
  })
})

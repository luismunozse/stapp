import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { ChecklistCard } from "@/components/checklist/checklist-card"

const respuesta = (status: number, cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } })

describe("ChecklistCard cuando no se puede leer", () => {
  const pedir = vi.fn()

  beforeEach(() => {
    pedir.mockReset()
    vi.stubGlobal("fetch", pedir)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("no dice que faltó completarlo: avisa y deja reintentar", async () => {
    pedir.mockResolvedValueOnce(respuesta(500, { error: "Error" }))
    render(<ChecklistCard ordenId="o1" soloLectura />)

    expect(await screen.findByText("No pudimos cargar el checklist")).toBeInTheDocument()
    expect(screen.queryByText(/No se completó el checklist/)).not.toBeInTheDocument()

    pedir.mockResolvedValueOnce(respuesta(200, { checklist: null, template: null }))
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText(/No se completó el checklist/)).toBeInTheDocument()
  })
})

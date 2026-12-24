// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

vi.mock("@/contexts/currency-context", () => ({ useTerminologia: () => () => "Equipo" }))
vi.mock("@/hooks/use-textos-equipo", () => ({ useTextosEquipo: () => ({}) }))

import { ChecklistPicker } from "@/components/cotizaciones/checklist-picker"

const responder = (cuerpo: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(cuerpo), { status }))

describe("Checklist del presupuesto: error de carga", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("no borra lo ya cargado y deja reintentar", async () => {
    let falla = true
    vi.stubGlobal(
      "fetch",
      vi.fn(() => (falla ? responder({ error: "x" }, 500) : responder({ template: { id: "t1", nombre: "T", items: [] } }))),
    )
    const onChange = vi.fn()
    render(
      <ChecklistPicker
        tipoDispositivoId="d1"
        value={{ templateId: "t1", tipoDispositivoId: "d1", valores: { a: true } }}
        onChange={onChange}
      />,
    )

    expect(await screen.findByText("No pudimos cargar el checklist.")).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()

    falla = false
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText("Checklist de recepción")).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })
})

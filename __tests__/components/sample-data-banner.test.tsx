import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { SampleDataBanner } from "@/components/onboarding/sample-data-banner"

const responder = (cuerpo: unknown, status = 200) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(cuerpo), { status })))

const limpiar = () => fireEvent.click(screen.getByRole("button", { name: "Limpiar datos de ejemplo" }))

describe("Aviso de datos de ejemplo", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("cuenta qué se borró y qué quedó", async () => {
    responder({ message: "Borramos 1 orden de ejemplo. Quedó Juan Pérez porque ya lo usaste." })
    render(<SampleDataBanner puedeBorrar />)
    limpiar()
    expect(await screen.findByText(/Quedó Juan Pérez/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Listo" })).toBeInTheDocument()
  })

  it("si falla, lo dice y se puede reintentar", async () => {
    responder({ error: "No pudimos borrar los datos de ejemplo. Probá de nuevo." }, 500)
    render(<SampleDataBanner puedeBorrar />)
    limpiar()
    expect(await screen.findByRole("alert")).toHaveTextContent("No pudimos borrar")
    expect(screen.getByRole("button", { name: "Limpiar datos de ejemplo" })).toBeEnabled()
  })

  it("a quien no es administrador no le ofrece borrar", () => {
    render(<SampleDataBanner puedeBorrar={false} />)
    expect(screen.getByText("datos de ejemplo")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Limpiar/ })).not.toBeInTheDocument()
  })
})

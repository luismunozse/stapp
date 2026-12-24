import { afterEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { CamposDelEquipo } from "@/components/ordenes/campos-del-equipo"

const TIPOS = [
  { codigo: "TORNO", nombre: "Torno", config: { camposExtra: [{ key: "largoBancada", label: "Largo de bancada", tipo: "text" }] } },
]

describe("CamposDelEquipo", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("usa el nombre del campo, no la clave interna", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(TIPOS))))
    render(<CamposDelEquipo tipo="TORNO" valores={{ largoBancada: "1 m", husillo: "40 mm" }} />)

    expect(await screen.findByText("Largo de bancada: 1 m")).toBeInTheDocument()
    // Un campo que el taller borró de la configuración no se pierde.
    expect(screen.getByText("husillo: 40 mm")).toBeInTheDocument()
  })

  it("los tipos de fábrica tienen nombre aunque la lista no cargue", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })))
    vi.spyOn(console, "error").mockImplementation(() => {})
    render(<CamposDelEquipo tipo="COMPUTADORA" valores={{ tipoPc: "Notebook" }} />)

    expect(await screen.findByText("Tipo de PC: Notebook")).toBeInTheDocument()
  })
})

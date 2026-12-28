import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, pais: "AR", timezone: "America/Argentina/Buenos_Aires", rubro: "relojeria" }),
  useTerminologia: () => (k: string) => ({ equipo: "Pieza", equipoPlural: "Piezas" } as Record<string, string>)[k] ?? k,
}))
vi.mock("@/components/cotizaciones/cliente-selector", () => ({ ClienteSelector: () => null }))
vi.mock("@/components/cotizaciones/item-row", () => ({ calcItemNeto: () => 0, ItemRow: () => null }))

import { CotizacionForm } from "@/components/cotizaciones/cotizacion-form"

const abrir = (tipos: unknown[]) => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    ({ ok: true, json: async () => (String(url).includes("tipos-dispositivo") ? tipos : String(url).includes("configuracion") ? {} : []) }) as Response
  ))
  render(<ModalProvider><CotizacionForm tipo="PRESUPUESTO" onClose={vi.fn()} onSuccess={vi.fn()} /></ModalProvider>)
}
const selectorTipo = () => screen.getByText("Tipo de pieza *").parentElement!.querySelector('[role="combobox"]')!
const RELOJ = { id: "t1", codigo: "RELOJ", nombre: "Reloj" }

describe("presupuesto: tipo único", () => {
  beforeEach(() => vi.unstubAllGlobals())

  it("queda elegido cuando es el único del negocio, y los textos concuerdan", async () => {
    abrir([RELOJ])
    await waitFor(() => expect(selectorTipo()).toHaveTextContent("Reloj"))
    expect(screen.getByText("Datos de la pieza")).toBeInTheDocument()
  })

  it("con dos tipos hay que elegir", async () => {
    abrir([RELOJ, { id: "t2", codigo: "JOYA", nombre: "Joya" }])
    await new Promise((r) => setTimeout(r, 50))
    expect(selectorTipo()).toHaveTextContent("Seleccionar...")
  })
})

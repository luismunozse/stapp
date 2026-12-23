import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, rubro: "generico" }),
  useTerminologia: () => (k: string) =>
    ({ equipo: "Cortadora", equipoPlural: "Cortadoras", serie: "Número de serie" } as Record<string, string>)[k] ?? k,
}))

import { ReparacionesExpressDialog } from "@/components/clientes/detalle/reparaciones-express-dialog"

const TIPOS = [
  { codigo: "CORTADORA", nombre: "Cortadora", config: { campos: { imei: { visible: true, label: "N° de motor" } } } },
  { codigo: "BORDEADORA", nombre: "Bordeadora", config: {} },
]
const abrir = (tipos: unknown[]) => {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
    ({ ok: true, json: async () => (url.includes("tipos-dispositivo") ? tipos : { ordenes: [], totalCargado: 0, saldoNuevo: 0 }) }) as Response
  )
  vi.stubGlobal("fetch", fetchMock)
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <ReparacionesExpressDialog
        cliente={{ id: "cli-1", nombre: "Ana" } as any}
        saldoActual={0}
        open
        onOpenChange={vi.fn()}
        onDone={vi.fn()}
      />
    </SWRConfig>
  )
  return fetchMock
}
const completar = () => {
  fireEvent.change(screen.getByPlaceholderText("Modelo o descripción"), { target: { value: "Honda HRX" } })
  fireEvent.change(screen.getByPlaceholderText("Trabajo realizado"), { target: { value: "Afilado" } })
  fireEvent.change(screen.getByPlaceholderText("0"), { target: { value: "5000" } })
  fireEvent.click(screen.getByRole("button", { name: /Cargar a cuenta corriente/ }))
}

describe("reparaciones express: tipo único", () => {
  beforeEach(() => vi.unstubAllGlobals())

  it("con un solo tipo no hay que elegirlo y se guarda con ese", async () => {
    const fetchMock = abrir(TIPOS.slice(0, 1))
    // El dato que identifica también sale del tipo.
    await screen.findByText("N° de motor")
    completar()
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === "/api/reparaciones-express")).toBe(true))
    const [, init] = fetchMock.mock.calls.find(([u]) => u === "/api/reparaciones-express")!
    expect(JSON.parse(String(init!.body)).reparaciones[0]).toMatchObject({ tipoDispositivo: "CORTADORA", dispositivo: "Honda HRX" })
  })

  it("con varios tipos sigue siendo obligatorio elegir", async () => {
    const fetchMock = abrir(TIPOS)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    completar()
    await new Promise((r) => setTimeout(r, 30))
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/reparaciones-express")).toBe(false)
  })
})

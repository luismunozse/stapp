// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("@/contexts/currency-context", () => ({ useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }) }))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn() }) }))
vi.mock("@/hooks/use-puede-cobrar", () => ({ usePuedeCobrar: () => true }))
vi.mock("@/components/ordenes/cobrar-multiple-dialog", () => ({ CobrarMultipleDialog: () => null }))

import { ClienteOrdenesPendientes } from "@/components/clientes/detalle/cliente-ordenes-pendientes"
import { ItemRow } from "@/components/cotizaciones/item-row"

afterEach(() => vi.unstubAllGlobals())

it("ficha del cliente: mientras carga no dice que no tiene deuda", async () => {
  let contestar: (r: unknown) => void = () => {}
  vi.stubGlobal("fetch", vi.fn(() => new Promise((r) => { contestar = r })))
  render(<SWRConfig value={{ provider: () => new Map() }}><ClienteOrdenesPendientes clienteId="c" clienteNombre="Ana" /></SWRConfig>)
  expect(screen.queryByText("Sin deuda pendiente")).not.toBeInTheDocument()
  contestar({ ok: true, json: async () => [] })
  expect(await screen.findByText("Sin deuda pendiente")).toBeInTheDocument()
})

const buscar = (responder: (url: string) => unknown) => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => responder(String(url))))
  render(<ItemRow item={{ descripcion: "", cantidad: 1, precioUnitario: 0, descuentoValor: 0 }} index={0} onUpdate={vi.fn()} onRemove={vi.fn()} />)
  fireEvent.click(screen.getAllByTitle(/^Buscar/i)[0])
  fireEvent.change(screen.getAllByPlaceholderText(/^Buscar/i)[0], { target: { value: "pantalla" } })
}
const bien = (body: unknown) => ({ ok: true, json: async () => body })

it("presupuesto: si falla la búsqueda, lo dice", async () => {
  buscar(() => ({ ok: false, status: 500, json: async () => ({}) }))
  expect((await screen.findAllByText(/No pudimos buscar/, {}, { timeout: 2000 })).length).toBeGreaterThan(0)
})

it("presupuesto: si busca bien y no hay nada, dice que no hay coincidencias", async () => {
  buscar((url) => bien(url.includes("/api/servicios") ? { servicios: [] } : []))
  expect((await screen.findAllByText(/Nada coincide con/, {}, { timeout: 2000 })).length).toBeGreaterThan(0)
  expect(screen.queryByText(/No pudimos buscar/)).not.toBeInTheDocument()
})

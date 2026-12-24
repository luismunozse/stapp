import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { SWRConfig } from "swr"

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d }),
}))

import LotesPage from "@/app/(dashboard)/inventario/lotes/page"

const LOTE = {
  lote_id: "l1", inventario_id: "i1", nombre: "Batería", inventario_nombre: "Batería", codigo_lote: "A1",
  cantidad_actual: 4, fecha_vencimiento: "2026-12-01", dias_restantes: -5,
}

describe("dar de baja lotes vencidos descuenta stock: pregunta antes", () => {
  const pedidos: string[] = []
  beforeEach(() => {
    pedidos.length = 0
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") pedidos.push(url)
      return new Response(JSON.stringify(init?.method === "POST" ? { count: 1 } : { data: [LOTE] }))
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  const tocar = async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <LotesPage />
      </SWRConfig>
    )
    fireEvent.click(await screen.findByRole("button", { name: "Marcar vencidos (1)" }))
  }

  it("si dice que no, no descuenta nada", async () => {
    confirm.mockResolvedValue(false)
    await tocar()
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      description: "Se marca 1 lote como vencido y sus unidades se descuentan del stock.",
    })))
    expect(pedidos).toEqual([])
  })

  it("si acepta, los da de baja", async () => {
    confirm.mockResolvedValue(true)
    await tocar()
    expect(await screen.findByText("Se marcó 1 lote como vencido y se descontó del stock.")).toBeInTheDocument()
    expect(pedidos).toEqual(["/api/inventario/lotes/marcar-vencidos"])
  })
})

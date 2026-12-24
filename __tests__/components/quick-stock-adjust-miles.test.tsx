import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const showError = vi.fn()
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ showError }) }))

import { QuickStockAdjust } from "@/components/inventario/quick-stock-adjust"

describe("ajuste rápido de stock", () => {
  afterEach(() => vi.unstubAllGlobals())

  it('fijar el stock en "1.500" guarda mil quinientas unidades, no una', async () => {
    const enviado: unknown[] = []
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      enviado.push(JSON.parse(String(init?.body)))
      return new Response("{}")
    }))
    const onAdjusted = vi.fn()
    render(<QuickStockAdjust itemId="i1" currentStock={10} onAdjusted={onAdjusted} />)

    fireEvent.click(screen.getByRole("button", { name: /ajustar stock/i }))
    fireEvent.click(await screen.findByRole("button", { name: "Fijar" }))
    fireEvent.change(screen.getByLabelText("Nuevo stock"), { target: { value: "1.500" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))

    await waitFor(() => expect(onAdjusted).toHaveBeenCalled())
    expect(enviado).toEqual([{ mode: "absolute", value: 1500 }])
  })
})

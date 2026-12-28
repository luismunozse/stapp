/**
 * En la web instalada, deslizar 150 px hacia abajo recarga la página. Lo hacía también con una
 * ventana abierta o con cambios sin guardar, y se perdía lo cargado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"

vi.mock("next/navigation", () => ({ usePathname: () => "/ordenes" }))

import { PWARecovery } from "@/components/pwa/pwa-recovery"
import { marcarCambios } from "@/lib/cambios-sin-guardar"

const original = window.location
const reload = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  reload.mockClear()
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Object.defineProperty(window, "location", { configurable: true, value: original })
})

async function deslizar(desde: Element = document.body) {
  fireEvent.touchStart(desde, { touches: [{ clientY: 10 }] })
  fireEvent.touchMove(desde, { touches: [{ clientY: 220 }] })
  fireEvent.touchEnd(desde)
  await act(async () => { await vi.advanceTimersByTimeAsync(500) })
}

describe("web instalada: deslizar para recargar", () => {
  it("sin nada abierto, recarga", async () => {
    render(<PWARecovery />)
    await deslizar()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it.each(["dialog", "alertdialog", "listbox", "menu"])("con un %s abierto no recarga", async (role) => {
    render(<><PWARecovery /><div role={role} data-state="open">Cobro</div></>)
    await deslizar(screen.getByText("Cobro"))
    expect(reload).not.toHaveBeenCalled()
  })

  it("con una ventana hecha a mano no recarga", async () => {
    render(<><PWARecovery /><div role="dialog" aria-modal="true">Firma</div></>)
    await deslizar(screen.getByText("Firma"))
    expect(reload).not.toHaveBeenCalled()
  })

  it("con cambios sin guardar no recarga", async () => {
    render(<PWARecovery />)
    const id = Symbol("form")
    marcarCambios(id, true)
    await deslizar()
    expect(reload).not.toHaveBeenCalled()
    marcarCambios(id, false)
  })

  it("no deja un botón flotante encima de Guardar", () => {
    render(<PWARecovery />)
    expect(screen.queryByRole("button", { name: "Refrescar página" })).not.toBeInTheDocument()
  })
})

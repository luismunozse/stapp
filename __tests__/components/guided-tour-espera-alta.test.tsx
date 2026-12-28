import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, render } from "@testing-library/react"

const { drive, ruta } = vi.hoisted(() => ({ drive: vi.fn(), ruta: { actual: "/dashboard" } }))
vi.mock("driver.js", () => ({ driver: () => ({ drive, destroy: vi.fn() }) }))
vi.mock("driver.js/dist/driver.css", () => ({}))
vi.mock("next/navigation", () => ({ usePathname: () => ruta.actual }))
vi.mock("@/hooks/use-capa-prioritaria", () => ({ useCapaPrioritaria: (_capa: string, listo: boolean) => listo }))

import { GuidedTour } from "@/components/guided-tour"

const pantalla = () => (
  <>
    <a id="nav-dashboard" href="/dashboard">
      Inicio
    </a>
    <GuidedTour />
  </>
)
const esperar = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

describe("El tour espera a que termine el alta", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    drive.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it("en /onboarding no arranca; al salir, sí", async () => {
    ruta.actual = "/onboarding"
    const { rerender } = render(pantalla())
    await esperar(3000)
    expect(drive).not.toHaveBeenCalled()

    ruta.actual = "/dashboard"
    rerender(pantalla())
    await esperar(1000)
    expect(drive).toHaveBeenCalledTimes(1)
  })

  it("no tapa un diálogo abierto: arranca cuando se cierra", async () => {
    ruta.actual = "/ordenes"
    const dialogo = document.createElement("div")
    dialogo.setAttribute("role", "dialog")
    dialogo.setAttribute("data-state", "open")
    document.body.append(dialogo)
    render(pantalla())
    await esperar(3000)
    expect(drive).not.toHaveBeenCalled()

    dialogo.remove()
    await esperar(1000)
    expect(drive).toHaveBeenCalledTimes(1)
  })
})

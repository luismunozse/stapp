import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render } from "@testing-library/react"

const nativa = vi.hoisted(() => ({ actual: false }))
vi.mock("@/lib/capacitor", () => ({ isNativePlatform: () => nativa.actual }))

let instalada = true
let menosMovimiento = false

// Cada apertura de la app es una carga nueva: módulo nuevo.
const abrir = async (ruta = "/dashboard") => {
  window.history.pushState({}, "", ruta)
  vi.resetModules()
  const { AperturaNavidad } = await import("@/components/shared/apertura-navidad")
  return render(<AperturaNavidad />)
}
const visible = (c: HTMLElement) => c.querySelector(".navidad-apertura") !== null

describe("AperturaNavidad", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-24T12:00:00-03:00"))
    sessionStorage.clear()
    localStorage.clear()
    nativa.actual = false
    instalada = true
    menosMovimiento = false
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduced-motion") ? menosMovimiento : q.includes("standalone") ? instalada : false,
      addEventListener: () => {}, removeEventListener: () => {},
    }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("aparece al abrir el acceso directo y se va sola", async () => {
    const { container } = await abrir()
    expect(visible(container)).toBe(true)
    act(() => { vi.advanceTimersByTime(3000) })
    expect(visible(container)).toBe(false)
  })

  it("aparece en la app de Android", async () => {
    instalada = false
    nativa.actual = true
    expect(visible((await abrir()).container)).toBe(true)
  })

  it("se cierra al tocarla", async () => {
    const { container } = await abrir()
    fireEvent.pointerDown(container.querySelector(".navidad-apertura")!)
    expect(visible(container)).toBe(false)
  })

  it("no se repite al recargar dentro de la misma sesión", async () => {
    ;(await abrir()).unmount()
    vi.advanceTimersByTime(3 * 60 * 60 * 1000)
    expect(visible((await abrir()).container)).toBe(false)
  })

  it("otra ventana a los pocos minutos no la repite; una apertura más tarde sí", async () => {
    ;(await abrir()).unmount()
    sessionStorage.clear()
    vi.advanceTimersByTime(5 * 60 * 1000)
    const segunda = await abrir()
    expect(visible(segunda.container)).toBe(false)
    segunda.unmount()
    sessionStorage.clear()
    vi.advanceTimersByTime(30 * 60 * 1000)
    expect(visible((await abrir()).container)).toBe(true)
  })

  it("si el almacenamiento está bloqueado no rompe la app ni aparece", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("bloqueado") }, setItem: () => { throw new Error("bloqueado") }, clear: () => {} })
    expect(visible((await abrir()).container)).toBe(false)
  })

  it.each([
    ["en el navegador común", () => { instalada = false }, "/dashboard"],
    ["fuera de fecha", () => { vi.setSystemTime(new Date("2027-01-07T12:00:00-03:00")) }, "/dashboard"],
    ["con movimiento reducido", () => { menosMovimiento = true }, "/dashboard"],
    ["en la pantalla de paso de la app", () => {}, "/app-entry"],
    ["en el catálogo del taller", () => {}, "/catalogo/mi-taller"],
  ])("no aparece %s", async (_n, preparar, ruta) => {
    preparar()
    expect(visible((await abrir(ruta)).container)).toBe(false)
  })
})

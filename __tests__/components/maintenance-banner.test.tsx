import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { MaintenanceBanner } from "@/components/shared/maintenance-banner"

const MENSAJE = "El domingo de 2 a 4 de la mañana vamos a hacer tareas de mantenimiento y el sistema puede no responder."
const altoReservado = () => document.documentElement.style.getPropertyValue("--aviso-alto")

describe("aviso general de mantenimiento en el celular", () => {
  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(72)
  })
  afterEach(() => vi.restoreAllMocks())

  // En la app la barra de arriba suma el alto de la hora y la batería: con
  // `top-14` fijo el aviso quedaba escondido detrás.
  it("se ubica debajo de la barra de arriba contando la zona de la hora", () => {
    render(<MaintenanceBanner message={MENSAJE} severity="WARNING" />)
    const contenedor = screen.getByRole("status").parentElement!
    expect(contenedor.className).toContain("top-[calc(3.5rem+env(safe-area-inset-top,0px))]")
    expect(contenedor.className).not.toMatch(/(^|\s)top-14(\s|$)/)
  })

  it("no corta el texto en pantallas angostas", () => {
    render(<MaintenanceBanner message={MENSAJE} severity="WARNING" />)
    expect(screen.getByText(MENSAJE).className.split(/\s+/)).not.toContain("truncate")
  })

  it("reserva su alto real para no tapar lo de abajo, y lo libera al cerrarlo", () => {
    const { unmount } = render(<MaintenanceBanner message={MENSAJE} severity="WARNING" />)
    expect(altoReservado()).toBe("72px")
    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }))
    expect(screen.queryByText(MENSAJE)).toBeNull()
    expect(altoReservado()).toBe("0px")
    unmount()
    expect(altoReservado()).toBe("")
  })
})

describe("aviso general y la barra de arriba", () => {
  beforeEach(() => localStorage.clear())

  // Flotando arriba tapaba el buscador, el asistente y el plan.
  it.each(["INFO", "WARNING", "CRITICAL"] as const)("en computadora no flota sobre la barra (%s)", (severity) => {
    render(<MaintenanceBanner message={MENSAJE} severity={severity} />)
    const clases = screen.getByRole("status").parentElement!.className.split(/\s+/)
    expect(!clases.includes("fixed") || clases.includes("lg:static")).toBe(true)
    expect(screen.getByText(MENSAJE).className).not.toContain("truncate")
  })

  // Convive con el aviso de prueba, que en el celular va fijo en ese lugar.
  it("uno informativo va en su lugar también en el celular y no reserva alto", () => {
    render(<MaintenanceBanner message={MENSAJE} severity="INFO" />)
    expect(screen.getByRole("status").parentElement!.className.split(/\s+/)).not.toContain("fixed")
    expect(altoReservado()).toBe("")
  })

  it("si ya se cerró, no vuelve a aparecer", () => {
    const { unmount } = render(<MaintenanceBanner message={MENSAJE} severity="INFO" />)
    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }))
    unmount()
    render(<MaintenanceBanner message={MENSAJE} severity="INFO" />)
    expect(screen.queryByText(MENSAJE)).toBeNull()
  })
})

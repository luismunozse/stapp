import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { MaintenanceBanner } from "@/components/shared/maintenance-banner"

const MENSAJE = "El domingo de 2 a 4 de la mañana vamos a hacer tareas de mantenimiento y el sistema puede no responder."
const altoReservado = () => document.documentElement.style.getPropertyValue("--aviso-alto")

describe("aviso general en el celular", () => {
  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(72)
  })
  afterEach(() => vi.restoreAllMocks())

  // En la app la barra de arriba suma el alto de la hora y la batería: con
  // `top-14` fijo el aviso quedaba escondido detrás.
  it("se ubica debajo de la barra de arriba contando la zona de la hora", () => {
    render(<MaintenanceBanner message={MENSAJE} severity="INFO" />)
    const contenedor = screen.getByRole("status").parentElement!
    expect(contenedor.className).toContain("top-[calc(3.5rem+env(safe-area-inset-top,0px))]")
    expect(contenedor.className).not.toMatch(/(^|\s)top-14(\s|$)/)
  })

  it("no corta el texto en pantallas angostas", () => {
    render(<MaintenanceBanner message={MENSAJE} severity="INFO" />)
    expect(screen.getByText(MENSAJE).className.split(/\s+/)).not.toContain("truncate")
  })

  it("reserva su alto real para no tapar lo de abajo, y lo libera al cerrarlo", () => {
    const { unmount } = render(<MaintenanceBanner message={MENSAJE} severity="INFO" />)
    expect(altoReservado()).toBe("72px")
    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }))
    expect(screen.queryByText(MENSAJE)).toBeNull()
    expect(altoReservado()).toBe("0px")
    unmount()
    expect(altoReservado()).toBe("")
  })
})

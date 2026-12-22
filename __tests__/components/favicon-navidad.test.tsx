import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, waitFor } from "@testing-library/react"
import { FaviconNavidad } from "@/components/shared/favicon-navidad"

const ruta = vi.hoisted(() => ({ actual: "/dashboard" }))
vi.mock("next/navigation", () => ({ usePathname: () => ruta.actual }))

const enFecha = (iso: string) => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(iso))
}
const agregarIcono = (href: string, rel = "icon") => {
  const link = document.createElement("link")
  link.rel = rel
  link.setAttribute("href", href)
  document.head.appendChild(link)
  return link
}

describe("FaviconNavidad", () => {
  beforeEach(() => {
    ruta.actual = "/dashboard"
    enFecha("2026-12-24T12:00:00-03:00")
  })
  afterEach(() => {
    vi.useRealTimers()
    document.head.innerHTML = ""
  })

  it("cambia todos los íconos de pestaña y deja quieto el del acceso directo", () => {
    const a = agregarIcono("/favicon.svg")
    const b = agregarIcono("/favicon.svg?v=1")
    const apple = agregarIcono("/apple-touch-icon.png", "apple-touch-icon")
    render(<FaviconNavidad />)
    expect(a.getAttribute("href")).toBe("/favicon-navidad.svg")
    expect(b.getAttribute("href")).toBe("/favicon-navidad.svg")
    expect(apple.getAttribute("href")).toBe("/apple-touch-icon.png")
  })

  it("alcanza al ícono que Next agrega después, al navegar", async () => {
    render(<FaviconNavidad />)
    const nuevo = agregarIcono("/favicon.svg")
    await waitFor(() => expect(nuevo.getAttribute("href")).toBe("/favicon-navidad.svg"))
  })

  it("fuera de fecha no toca nada", () => {
    enFecha("2027-01-07T12:00:00-03:00")
    const a = agregarIcono("/favicon.svg")
    render(<FaviconNavidad />)
    expect(a.getAttribute("href")).toBe("/favicon.svg")
  })

  it("en el catálogo público del taller queda el normal, también al llegar navegando", () => {
    const a = agregarIcono("/favicon.svg")
    const { rerender } = render(<FaviconNavidad />)
    ruta.actual = "/catalogo/mi-taller"
    rerender(<FaviconNavidad />)
    expect(a.getAttribute("href")).toBe("/favicon.svg")
  })
})

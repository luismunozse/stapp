import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { render } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { NievePanelNavidad } from "@/components/shared/nieve-panel-navidad"

const ruta = vi.hoisted(() => ({ actual: "/dashboard" }))
vi.mock("next/navigation", () => ({ usePathname: () => ruta.actual }))

const enFecha = (iso: string) => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(iso))
}
const capa = (c: HTMLElement) => c.querySelector<HTMLElement>(".navidad-nieve-panel")

describe("NievePanelNavidad", () => {
  beforeEach(() => {
    ruta.actual = "/dashboard"
    enFecha("2026-12-24T12:00:00-03:00")
  })
  afterEach(() => vi.useRealTimers())

  it("cae detrás del contenido, sin clics, sin lector de pantalla y sin imprimirse", () => {
    const el = capa(render(<NievePanelNavidad />).container)!
    expect(el.getAttribute("aria-hidden")).toBe("true")
    for (const clase of ["-z-10", "pointer-events-none", "overflow-hidden", "print:hidden"]) {
      expect(el.classList.contains(clase)).toBe(true)
    }
  })

  it("en el celular hay la mitad de los copos", () => {
    const copos = Array.from(capa(render(<NievePanelNavidad />).container)!.children)
    const soloGrande = copos.filter((c) => c.classList.contains("hidden") && c.classList.contains("sm:block"))
    expect(soloGrande).toHaveLength(copos.length / 2)
  })

  it.each(["/pos", "/pos/algo"])("no aparece en el punto de venta (%s)", (r) => {
    ruta.actual = r
    expect(capa(render(<NievePanelNavidad />).container)).toBeNull()
  })

  it("una sección que solo empieza parecido sí la tiene", () => {
    ruta.actual = "/posventa"
    expect(capa(render(<NievePanelNavidad />).container)).not.toBeNull()
  })

  it("fuera de fecha no aparece, y el servidor nunca la dibuja", () => {
    expect(renderToString(<NievePanelNavidad />)).toBe("")
    enFecha("2027-01-07T12:00:00-03:00")
    expect(capa(render(<NievePanelNavidad />).container)).toBeNull()
  })

  it("el contenedor del panel no pinta fondo: taparía la nieve, que va en z negativo", () => {
    const layout = readFileSync("app/(dashboard)/layout.tsx", "utf8")
    expect(layout).toContain("<NievePanelNavidad />")
    expect(layout).not.toMatch(/min-h-dvh[^"]*bg-/)
  })
})

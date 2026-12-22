import { describe, it, expect } from "vitest"
import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { render, screen } from "@testing-library/react"
import { STAppSpinner } from "@/components/shared/stapp-spinner"
import { Spinner } from "@/components/ui/spinner"

const PANEL = join(process.cwd(), "app/(dashboard)")
const carpetas = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(dir, e.name))
const tienePagina = (dir: string): boolean => existsSync(join(dir, "page.tsx")) || carpetas(dir).some(tienePagina)
/** Carpetas donde se puede navegar entre dos pantallas sin salir de ellas. */
const conVariasPantallas = (dir: string): string[] => {
  const hijas = carpetas(dir).filter(tienePagina)
  const pantallas = hijas.length + (existsSync(join(dir, "page.tsx")) ? 1 : 0)
  return [...(pantallas > 1 ? [dir] : []), ...hijas.flatMap(conVariasPantallas)]
}

describe("STAppSpinner", () => {
  it("muestra el teléfono y el aro, y avisa al lector de pantalla", () => {
    const { container } = render(<STAppSpinner />)
    expect(screen.getByRole("status").textContent).toContain("Cargando…")
    expect(container.querySelector("svg.animate-spin")).not.toBeNull()
    expect(container.querySelectorAll("svg")).toHaveLength(2)
  })

  it("acepta un texto propio", () => {
    render(<STAppSpinner label="Buscando órdenes…" />)
    expect(screen.getByRole("status").textContent).toContain("Buscando órdenes…")
  })

  it("el chico es el aro solo", () => {
    const { container } = render(<Spinner />)
    expect(container.querySelectorAll("svg")).toHaveLength(1)
  })
})

describe("cambio de pantalla", () => {
  it("cada sección del panel con varias pantallas tiene su estado de carga", () => {
    const faltan = conVariasPantallas(PANEL).filter((dir) => !existsSync(join(dir, "loading.tsx")))
    expect(faltan.map((dir) => dir.slice(PANEL.length))).toEqual([])
  })
})

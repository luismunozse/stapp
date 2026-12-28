import { describe, it, expect, beforeAll } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import postcss from "postcss"
import tailwindcss from "tailwindcss"
import config from "@/tailwind.config"

/**
 * Lo que llega al navegador, no lo que dice globals.css: Tailwind descarta de un `@layer`
 * toda regla cuya clase no aparece en el código. Las `.recharts-*` las pone la librería,
 * así que ninguna se publicaba (se vio en producción el 2026-12-28).
 */
const fuente = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8")
let css = ""

beforeAll(async () => {
  const clases = "text-primary text-primary-foreground bg-primary text-primary/80"
  const salida = await postcss([tailwindcss({ ...config, content: [{ raw: clases }] })]).process(fuente, { from: undefined })
  css = salida.css
}, 30_000)

const declaraciones = (selector: string) =>
  css.match(new RegExp(`${selector.replace(/[.\\/]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? ""

describe("estilos que llegan al navegador", () => {
  it("las reglas de los gráficos se publican todas", () => {
    const enFuente = new Set(fuente.replace(/\/\*[\s\S]*?\*\//g, "").match(/\.recharts-[\w-]+/g))
    expect(enFuente.size).toBeGreaterThan(5)
    expect([...enFuente].filter((clase) => !css.includes(clase))).toEqual([])
  })

  it("la leyenda de los gráficos va en el color del texto", () => {
    expect(declaraciones(".recharts-legend-item-text")).toContain("color: hsl(var(--foreground)) !important")
  })

  it("el color principal, como letra, usa su tono de texto", () => {
    expect(declaraciones(".text-primary")).toContain("var(--primary-text)")
    expect(declaraciones(".bg-primary")).toContain("var(--primary)")
    expect(declaraciones(".text-primary-foreground")).toContain("var(--primary-foreground)")
  })
})

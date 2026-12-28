import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

/**
 * Contraste AA de los colores base (app/globals.css). Se calcula sobre los
 * valores reales, así un cambio de tono que deje un botón ilegible no pasa.
 */
const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8")
const corte = css.indexOf("  .dark {")
const TEMAS = {
  claro: leerTokens(css.slice(css.indexOf("  :root,\n  .catalogo-storefront {"), corte)),
  oscuro: leerTokens(css.slice(corte, css.indexOf("@layer base", corte))),
}

type Rgb = [number, number, number]

function leerTokens(bloque: string): Record<string, Rgb> {
  const tokens: Record<string, Rgb> = {}
  for (const [, nombre, h, s, l] of bloque.matchAll(/--([\w-]+):\s*([\d.]+) ([\d.]+)% ([\d.]+)%;/g)) {
    tokens[nombre] = aRgb(Number(h), Number(s) / 100, Number(l) / 100)
  }
  return tokens
}

function aRgb(h: number, s: number, l: number): Rgb {
  const canal = (n: number) => {
    const k = (n + h / 30) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [canal(0), canal(8), canal(4)]
}

function luminancia(c: Rgb) {
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contraste(a: Rgb, b: Rgb) {
  const [clara, oscura] = [luminancia(a), luminancia(b)].sort((x, y) => y - x)
  return (clara + 0.05) / (oscura + 0.05)
}

const mezclar = (a: Rgb, b: Rgb, cuanto: number) =>
  a.map((v, i) => v * cuanto + b[i] * (1 - cuanto)) as Rgb

describe.each(Object.entries(TEMAS))("contraste en tema %s", (_, t) => {
  it.each(["primary", "destructive", "success", "warning", "info"])("la letra sobre %s llega a 4,5", (color) => {
    expect(contraste(t[color], t[`${color}-foreground`])).toBeGreaterThanOrEqual(4.5)
  })

  it.each(["destructive", "success", "info"])("%s se sigue leyendo con el mouse encima", (color) => {
    const encima = mezclar(t[color], t.card, 0.9)
    expect(contraste(encima, t[`${color}-foreground`])).toBeGreaterThanOrEqual(4.5)
  })

  it.each(["destructive-text", "success-text", "warning-text", "info-text", "muted-foreground"])(
    "%s se lee sobre fondo, tarjeta y gris",
    (color) => {
      for (const fondo of ["background", "card", "muted"]) {
        expect(contraste(t[color], t[fondo]), fondo).toBeGreaterThanOrEqual(4.5)
      }
    }
  )

  it("el foco se distingue del fondo (3)", () => {
    for (const fondo of ["background", "card", "popover"]) {
      expect(contraste(t.ring, t[fondo]), fondo).toBeGreaterThanOrEqual(3)
    }
  })
})

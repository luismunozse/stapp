import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import colores from "tailwindcss/colors"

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

  // El ítem activo del menú, los avatares y las etiquetas: letra del color
  // principal sobre ese mismo color al 10 o 20 %.
  it("el color principal se lee como texto, también sobre su propio fondo claro", () => {
    for (const fondo of ["background", "card", "muted"]) {
      expect(contraste(t["primary-text"], t[fondo]), fondo).toBeGreaterThanOrEqual(4.5)
      expect(contraste(t["primary-text"], mezclar(t.primary, t[fondo], 0.1)), `${fondo} al 10 %`).toBeGreaterThanOrEqual(4.5)
    }
    expect(contraste(t["primary-text"], mezclar(t.primary, t.card, 0.2)), "al 20 %").toBeGreaterThanOrEqual(4.5)
  })

  it("el foco se distingue del fondo (3)", () => {
    for (const fondo of ["background", "card", "popover"]) {
      expect(contraste(t.ring, t[fondo]), fondo).toBeGreaterThanOrEqual(3)
    }
  })
})

const leer = (ruta: string) => readFileSync(path.join(process.cwd(), ruta), "utf8")

/** "blue-700" → sus tres canales, desde la paleta de Tailwind. */
function deLaPaleta(clase: string): Rgb {
  const [familia, tono] = clase.split("-")
  const hex = (colores as unknown as Record<string, Record<string, string>>)[familia][tono]
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb
}

const FAMILIAS = "blue|purple|indigo|teal|orange|gray|amber|pink|red|yellow|green"

describe("los colores fijos por tipo se leen en los dos temas", () => {
  it.each([
    "components/ordenes/notification-history.tsx",
    "components/caja/caja-resumen.tsx",
    "components/pagos/multi-pago-input.tsx",
    "components/configuracion/plantillas-whatsapp-editor.tsx",
  ])("%s", (ruta) => {
    for (const [, clases] of leer(ruta).matchAll(/"([^"\n]*)"/g)) {
      const claro = clases.match(new RegExp(`(?:^|\\s)text-((?:${FAMILIAS})-\\d+)`))?.[1]
      if (!claro) continue
      expect(contraste(deLaPaleta(claro), TEMAS.claro.card), `${clases} en claro`).toBeGreaterThanOrEqual(4.5)

      const oscuro = clases.match(new RegExp(`dark:text-((?:${FAMILIAS})-\\d+)`))?.[1]
      expect(oscuro, `${clases}: falta el color para el tema oscuro`).toBeDefined()
      expect(contraste(deLaPaleta(oscuro!), TEMAS.oscuro.card), `${clases} en oscuro`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each(["components/shared/maintenance-banner.tsx", "components/offline/sync-status-indicator.tsx"])(
    "la letra blanca de %s",
    (ruta) => {
      const fondos = [...leer(ruta).matchAll(/bg-([a-z]+-\d+)(?:\/(\d+))? text-white/g)]
      expect(fondos.length).toBeGreaterThan(0)
      for (const [clase, color, alfa] of fondos) {
        // Transparente sobre una pantalla clara es el peor caso para la letra blanca.
        const fondo = mezclar(deLaPaleta(color), [1, 1, 1], Number(alfa ?? 100) / 100)
        expect(contraste(fondo, [1, 1, 1]), clase).toBeGreaterThanOrEqual(4.5)
      }
    }
  )
})

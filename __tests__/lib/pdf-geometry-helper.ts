import { expect } from "vitest"
import { readFileSync } from "fs"
import { join } from "path"
import fontkitModule from "@pdf-lib/fontkit"
import type { PositionedText } from "./pdf-text-helper"

const fontkit = (fontkitModule as any).default || fontkitModule

// ---- real glyph metrics, from the same TTF files the generator embeds ----
const FONT_FILES: Array<[string, string]> = [
  ["ArchivoCondensed-Black", "ArchivoCondensed-Black.ttf"],
  ["ArchivoCondensed-Bold", "ArchivoCondensed-Bold.ttf"],
  ["Archivo-Black", "Archivo-Black.ttf"],
  ["Archivo-Bold", "Archivo-Bold.ttf"],
  ["Archivo-Regular", "Archivo-Regular.ttf"],
  ["IBMPlexMono", "IBMPlexMono-Regular.ttf"],
  ["Inter-Bold", "Inter-Bold.ttf"],
  ["Inter-Regular", "Inter-Regular.ttf"],
]
const fontCache = new Map<string, any>()
export function widthOf(run: PositionedText): number {
  const hit = FONT_FILES.find(([needle]) => run.font.includes(needle))
  if (!hit) throw new Error(`unknown font in PDF: "${run.font}"`)
  if (!fontCache.has(hit[1])) {
    fontCache.set(hit[1], fontkit.create(readFileSync(join(process.cwd(), "lib", "fonts", hit[1]))))
  }
  const font = fontCache.get(hit[1])
  return (font.layout(run.text).advanceWidth / font.unitsPerEm) * run.size
}

/** Every run inside the page (with a margin) and no two runs on top of each other. */
export function expectNoClippingNoOverlap(runs: PositionedText[], page: readonly number[]) {
  const [w, h] = page
  const boxes = runs.map((r) => {
    const width = widthOf(r)
    return { r, x1: r.x, x2: r.x + width, y1: r.y - r.size * 0.22, y2: r.y + r.size * 0.78 }
  })
  for (const b of boxes) {
    expect(b.x1, `"${b.r.text}" starts left of the page`).toBeGreaterThanOrEqual(8)
    expect(b.x2, `"${b.r.text}" runs past the right edge`).toBeLessThanOrEqual(w - 8)
    expect(b.y1, `"${b.r.text}" is below the bottom edge`).toBeGreaterThanOrEqual(8)
    expect(b.y2, `"${b.r.text}" is above the top edge`).toBeLessThanOrEqual(h - 8)
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (a.r.page !== b.r.page) continue
      const overlapX = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)
      const overlapY = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)
      expect(
        overlapX > 0.5 && overlapY > 0.5,
        `"${a.r.text}" overlaps "${b.r.text}" (page ${a.r.page + 1})`,
      ).toBe(false)
    }
  }
}

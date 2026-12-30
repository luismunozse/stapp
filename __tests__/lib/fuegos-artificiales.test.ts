import { describe, it, expect } from "vitest"
import { FuegosArtificiales, MAXIMO_CHISPAS } from "@/lib/fuegos-artificiales"

const crear = () => new FuegosArtificiales({ ancho: 420, alto: 460, horizonte: 330 })
const correr = (f: FuegosArtificiales, segundos: number) => {
  for (let i = 0; i < segundos * 60; i++) f.avanzar(1 / 60)
}

describe("FuegosArtificiales", () => {
  it("el show empieza vacío, se llena y termina solo, para no gastar batería", () => {
    const f = crear()
    expect(f.terminado).toBe(false)
    correr(f, 3)
    expect(f.chispas.length).toBeGreaterThan(50)
    correr(f, 9)
    expect(f.terminado).toBe(true)
    expect(f.chispas).toHaveLength(0)
    expect(f.luz).toBe(0)
  })

  it("un toque lanza uno más donde se tocó, aunque el show haya terminado", () => {
    const f = crear()
    correr(f, 12)
    f.lanzar(100, 120)
    expect(f.terminado).toBe(false)
    correr(f, 1)
    const xs = f.chispas.map((c) => c.x)
    const centro = xs.reduce((a, b) => a + b, 0) / xs.length
    expect(Math.abs(centro - 100)).toBeLessThan(25)
    correr(f, 5)
    expect(f.terminado).toBe(true)
  })

  it("tocar sin parar no la ahoga", () => {
    const f = crear()
    for (let i = 0; i < 200; i++) f.lanzar(50 + i, 100)
    let maximo = 0
    for (let i = 0; i < 180; i++) {
      f.avanzar(1 / 60)
      maximo = Math.max(maximo, f.chispas.length)
    }
    expect(maximo).toBeLessThanOrEqual(MAXIMO_CHISPAS)
  })

  it("volver de otra pestaña no adelanta el show de golpe", () => {
    const f = crear()
    f.avanzar(600)
    expect(f.tiempo).toBeLessThanOrEqual(0.1)
  })

  it("siempre dibuja lo mismo", () => {
    const [a, b] = [crear(), crear()]
    correr(a, 4)
    correr(b, 4)
    expect(a.chispas.map((c) => [c.x, c.y])).toEqual(b.chispas.map((c) => [c.x, c.y]))
  })
})

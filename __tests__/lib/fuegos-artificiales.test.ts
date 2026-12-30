import { describe, it, expect } from "vitest"
import { DATOS_POR_CHISPA, FuegosArtificiales, MAXIMO_CHISPAS, MAXIMO_HUMO, MAXIMO_LUCES, MEDIANOCHE } from "@/lib/fuegos-artificiales"

const crear = () => new FuegosArtificiales({ ancho: 440, horizonte: 340 })
const correr = (f: FuegosArtificiales, segundos: number) => {
  for (let i = 0; i < Math.round(segundos * 60); i++) f.avanzar(1 / 60)
}
const volcado = (f: FuegosArtificiales) => {
  const datos = new Float32Array(MAXIMO_CHISPAS * DATOS_POR_CHISPA)
  return datos.slice(0, f.volcar(datos) * DATOS_POR_CHISPA)
}

describe("FuegosArtificiales", () => {
  it("primero se apaga el 2026, después se escribe el 2027 y a la medianoche explotan", () => {
    const f = crear()
    expect([f.brilloViejo, f.escrito]).toEqual([1, 0])
    correr(f, 1.5)
    expect(f.brilloViejo).toBe(0)
    expect(f.escrito).toBeGreaterThan(0)
    expect(f.escrito).toBeLessThan(1)
    expect(f.luces).toHaveLength(0)
    correr(f, MEDIANOCHE - 1.5 + 0.1)
    expect(f.escrito).toBe(1)
    expect(f.luces.length).toBeGreaterThan(0)
  })

  it("termina solo, para no gastar batería", () => {
    const f = crear()
    correr(f, 5)
    expect(f.terminado).toBe(false)
    expect(f.cantidad).toBeGreaterThan(200)
    correr(f, 9)
    expect(f.terminado).toBe(true)
    expect(f.cantidad).toBe(0)
  })

  it("un toque lanza uno más donde se tocó, aunque el show haya terminado", () => {
    const f = crear()
    correr(f, 14)
    f.lanzar(120, 130)
    expect(f.terminado).toBe(false)
    correr(f, 1.2)
    expect(f.luces).toHaveLength(1)
    expect([f.luces[0].x, f.luces[0].y]).toEqual([120, 130])
    correr(f, 6)
    expect(f.terminado).toBe(true)
  })

  it("tocar sin parar no la ahoga", () => {
    const f = crear()
    for (let i = 0; i < 600; i++) {
      f.lanzar(50 + (i % 300), 100)
      f.avanzar(1 / 60)
      expect(f.cantidad).toBeLessThanOrEqual(MAXIMO_CHISPAS)
      expect(f.luces.length).toBeLessThanOrEqual(MAXIMO_LUCES)
      expect(f.humo.length).toBeLessThanOrEqual(MAXIMO_HUMO)
    }
  })

  it("volver de otra pestaña no adelanta el show de golpe", () => {
    const f = crear()
    f.avanzar(600)
    expect(f.tiempo).toBeLessThanOrEqual(0.1)
  })

  it("siempre dibuja lo mismo y nunca un valor roto", () => {
    const [a, b] = [crear(), crear()]
    correr(a, 4.2)
    correr(b, 4.2)
    const datos = volcado(a)
    expect(datos.length).toBeGreaterThan(0)
    expect(datos.every(Number.isFinite)).toBe(true)
    expect(datos).toEqual(volcado(b))
  })
})

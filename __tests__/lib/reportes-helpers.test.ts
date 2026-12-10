import { describe, it, expect } from "vitest"
import { comisionVendedorDevengada } from "@/lib/reportes/comision-vendedor"
import { rangoReporte } from "@/lib/reportes/periodo"
import { traerTodasOFallar } from "@/lib/supabase-paginar"

describe("comisionVendedorDevengada", () => {
  const base = { vendedor_id: "u1", porcentaje_comision: "10", total: "1210", iva_neto: "1000" }

  it("usa el neto sin IVA", () => {
    expect(comisionVendedorDevengada(base)).toBe(100)
  })
  it("sin iva_neto cae al total", () => {
    expect(comisionVendedorDevengada({ ...base, iva_neto: null })).toBe(121)
  })
  it("resta la proporción devuelta", () => {
    expect(comisionVendedorDevengada({ ...base, devoluciones_venta: [{ monto_devolucion: "605" }] })).toBe(50)
  })
  it("una comisión ya liquidada no se recalcula por devoluciones", () => {
    expect(
      comisionVendedorDevengada({ ...base, comision_pagada: true, devoluciones_venta: [{ monto_devolucion: "605" }] })
    ).toBe(100)
  })
  it("sin vendedor o sin porcentaje es 0", () => {
    expect(comisionVendedorDevengada({ ...base, vendedor_id: null })).toBe(0)
    expect(comisionVendedorDevengada({ ...base, porcentaje_comision: null })).toBe(0)
  })
})

describe("rangoReporte", () => {
  const tz = "America/Argentina/Buenos_Aires"
  // 1/11 01:00 UTC = 31/10 22:00 en Buenos Aires
  const now = new Date("2026-11-01T01:00:00Z")

  it("sin parámetros: del 1° del mes de la organización al fin de hoy", () => {
    const r = rangoReporte(null, null, tz, now)
    expect(r).toEqual({
      ok: true,
      desde: new Date("2026-10-01T03:00:00.000Z"),
      hasta: new Date("2026-11-01T02:59:59.999Z"),
    })
  })
  it("YYYY-MM-DD es el día de la organización", () => {
    const r = rangoReporte("2026-05-01", "2026-05-31", tz, now)
    expect(r).toEqual({
      ok: true,
      desde: new Date("2026-05-01T03:00:00.000Z"),
      hasta: new Date("2026-06-01T02:59:59.999Z"),
    })
  })
  it("un instante ISO completo se respeta", () => {
    const r = rangoReporte("2026-05-01T03:00:00.000Z", "2026-05-02T02:59:59.999Z", tz, now)
    expect(r.ok && r.desde.toISOString()).toBe("2026-05-01T03:00:00.000Z")
    expect(r.ok && r.hasta.toISOString()).toBe("2026-05-02T02:59:59.999Z")
  })
  it("rechaza fechas inválidas y rangos invertidos", () => {
    expect(rangoReporte("nada", null, tz, now)).toEqual({ ok: false, error: "Parámetro 'desde' inválido" })
    expect(rangoReporte(null, "nada", tz, now)).toEqual({ ok: false, error: "Parámetro 'hasta' inválido" })
    expect(rangoReporte("2026-06-10", "2026-06-01", tz, now).ok).toBe(false)
  })
})

describe("traerTodasOFallar", () => {
  const consulta = (resultado: unknown) => () => ({ range: () => Promise.resolve(resultado) })

  it("devuelve las filas", async () => {
    await expect(traerTodasOFallar(consulta({ data: [{ id: 1 }], error: null }))).resolves.toEqual([{ id: 1 }])
  })
  it("tira el error en vez de devolver filas a medias", async () => {
    await expect(traerTodasOFallar(consulta({ data: null, error: { message: "boom" } }))).rejects.toEqual({ message: "boom" })
  })
})

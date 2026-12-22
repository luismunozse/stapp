import { describe, expect, it, vi } from "vitest"

const respuestas: Array<{ data: unknown; error: unknown }> = []
const selects: string[] = []
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: () => ({
      select: (cols: string) => {
        selects.push(cols)
        return { eq: () => ({ single: async () => respuestas.shift() }) }
      },
    }),
  },
}))
vi.mock("@/lib/facturacion/tipo-emision", () => ({ tipoEmisionOrganizacion: vi.fn() }))

import { tasasIvaDelNegocio, tasasIvaOrganizacion, validarTasasNegocio } from "@/lib/inventario-iva"

describe("tasasIvaDelNegocio", () => {
  it("sin elección usa todas las del país", () => {
    expect(tasasIvaDelNegocio({ pais: "AR", iva_tasas: null })).toEqual([0, 10.5, 21, 27])
  })

  it("con elección devuelve las elegidas en el orden del país", () => {
    expect(tasasIvaDelNegocio({ pais: "AR", iva_tasas: [21, 10.5] })).toEqual([10.5, 21])
  })

  it("acepta las tasas como texto (NUMERIC[] llega como string)", () => {
    expect(tasasIvaDelNegocio({ pais: "AR", iva_tasas: ["21", "10.5"] })).toEqual([10.5, 21])
  })

  it("descarta las que el país no tiene y, si no queda ninguna, usa todas", () => {
    expect(tasasIvaDelNegocio({ pais: "AR", iva_tasas: [19, 21] })).toEqual([21])
    expect(tasasIvaDelNegocio({ pais: "AR", iva_tasas: [19] })).toEqual([0, 10.5, 21, 27])
  })
})

describe("validarTasasNegocio", () => {
  it("acepta tasas del país con la de por defecto marcada", () => {
    expect(validarTasasNegocio("AR", [21, 10.5], 21)).toBeNull()
  })

  it("pide al menos una tasa", () => {
    expect(validarTasasNegocio("AR", [], 21)).toBe("Elegí al menos una tasa de IVA")
  })

  it("rechaza una tasa que el país no tiene", () => {
    expect(validarTasasNegocio("AR", [21, 19], 21)).toBe("Tasa de IVA no admitida")
  })

  it("exige que la de por defecto esté marcada", () => {
    expect(validarTasasNegocio("AR", [10.5], 21)).toBe("La tasa por defecto tiene que estar entre las que usás")
  })
})

describe("tasasIvaOrganizacion", () => {
  it("lee las tasas elegidas por el negocio", async () => {
    selects.length = 0
    respuestas.push({ data: { pais: "AR", iva_tasas: ["21", "10.5"] }, error: null })
    expect(await tasasIvaOrganizacion("org-1")).toEqual([10.5, 21])
    expect(selects).toEqual(["pais, iva_tasas"])
  })

  it("sin la columna (migración 452 sin correr) usa las del país", async () => {
    selects.length = 0
    respuestas.push({ data: null, error: { code: "42703" } }, { data: { pais: "AR" }, error: null })
    expect(await tasasIvaOrganizacion("org-1")).toEqual([0, 10.5, 21, 27])
    expect(selects).toEqual(["pais, iva_tasas", "pais"])
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"

let org: Record<string, unknown> = {}
let usos: Record<number, number> = {}
const updates: unknown[] = []

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: (tabla: string) => {
      if (tabla === "organizations") {
        return {
          select: () => ({ eq: () => ({ single: async () => ({ data: org, error: null }) }) }),
          update: (datos: unknown) => {
            updates.push(datos)
            return { eq: async () => ({ error: null }) }
          },
        }
      }
      // inventario: conteo por tasa
      let tasa = -1
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => {
          if (col === "iva_tasa") tasa = v as number
          return q
        },
        is: async () => ({ count: usos[tasa] ?? 0, error: null }),
      }
      return q
    },
  },
}))
vi.mock("@/lib/facturacion/tipo-emision", () => ({ tipoEmisionOrganizacion: vi.fn() }))

import { guardarTasasNegocio } from "@/lib/inventario-iva"

describe("guardarTasasNegocio", () => {
  beforeEach(() => {
    org = { pais: "AR", iva_tasa: 21, iva_tasas: null }
    usos = {}
    updates.length = 0
  })

  it("sin tasas en el guardado no hace nada", async () => {
    expect(await guardarTasasNegocio("org-1", undefined, undefined, undefined)).toBeNull()
    expect(updates).toEqual([])
  })

  it("guarda las tasas elegidas en el orden del país", async () => {
    expect(await guardarTasasNegocio("org-1", [21, 10.5], undefined, undefined)).toBeNull()
    expect(updates).toEqual([{ iva_tasas: [10.5, 21] }])
  })

  it("rechaza una lista vacía o con valores que no son números", async () => {
    expect(await guardarTasasNegocio("org-1", [], undefined, undefined)).toEqual({
      error: "Elegí al menos una tasa de IVA",
      status: 400,
    })
    expect((await guardarTasasNegocio("org-1", ["21"], undefined, undefined))?.status).toBe(400)
    expect(updates).toEqual([])
  })

  it("valida contra la tasa por defecto nueva si viene en el mismo guardado", async () => {
    expect(await guardarTasasNegocio("org-1", [10.5], undefined, 10.5)).toBeNull()
    expect(await guardarTasasNegocio("org-1", [10.5], undefined, undefined)).toEqual({
      error: "La tasa por defecto tiene que estar entre las que usás",
      status: 400,
    })
  })

  it("no deja quitar una tasa que usa un producto", async () => {
    usos = { 10.5: 3, 27: 1 }
    expect(await guardarTasasNegocio("org-1", [21], undefined, undefined)).toEqual({
      error: "3 productos usan 10,5% y 1 producto usa 27%. Cambiales la tasa antes de quitarla.",
      status: 409,
    })
    expect(updates).toEqual([])
  })

  it("solo cuenta las tasas que se quitan respecto de la elección guardada", async () => {
    org = { pais: "AR", iva_tasa: 21, iva_tasas: [21] }
    usos = { 27: 5 }
    expect(await guardarTasasNegocio("org-1", [21, 10.5], undefined, undefined)).toBeNull()
  })
})

import { describe, it, expect } from "vitest"
import { cuerpoLimites, finDeDiaPersonalizado, limitesAFormulario } from "@/lib/superadmin-suscripciones"

const vacio = { limite_ordenes: "", limite_tecnicos: "", limite_clientes: "", limite_storage_mb: "", motivo: "" }

describe("superadmin suscripciones — pedidos", () => {
  it("la fecha de fin personalizada incluye el último día completo (Argentina)", () => {
    // Antes: 2026-12-31T00:00:00Z = 30/12 21:00 en Argentina.
    expect(finDeDiaPersonalizado("2026-12-31")).toBe("2027-01-01T02:59:59.999Z")
  })

  it("con los vigentes a la vista, un campo vacío borra ese override", () => {
    expect(cuerpoLimites("org-1", { ...vacio, limite_ordenes: "500" }, true)).toEqual({
      organizationId: "org-1",
      limite_ordenes: 500,
      limite_tecnicos: null,
      limite_clientes: null,
      limite_storage_mb: null,
    })
    expect(cuerpoLimites("org-1", vacio, true)).toMatchObject({ limite_ordenes: null, limite_storage_mb: null })
  })

  it("si no se pudieron leer los vigentes, los vacíos no se mandan", () => {
    expect(cuerpoLimites("org-1", { ...vacio, limite_tecnicos: "3", motivo: "enterprise" }, false)).toEqual({
      organizationId: "org-1",
      limite_tecnicos: 3,
      motivo: "enterprise",
    })
  })

  it("0 es un límite válido, no un campo vacío", () => {
    expect(cuerpoLimites("org-1", { ...vacio, limite_clientes: "0" }, false).limite_clientes).toBe(0)
  })

  it("los overrides vigentes llenan el formulario", () => {
    expect(limitesAFormulario({ limite_ordenes: 500, limite_tecnicos: null, limite_clientes: 0, motivo: null })).toEqual({
      limite_ordenes: "500",
      limite_tecnicos: "",
      limite_clientes: "0",
      limite_storage_mb: "",
      motivo: "",
    })
    expect(limitesAFormulario(null)).toEqual(vacio)
  })
})

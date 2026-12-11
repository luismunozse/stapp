import { describe, it, expect } from "vitest"
import { rutaRateLimit } from "@/lib/rate-limit-ruta"
import { getApiRateLimit } from "@/lib/rate-limit"

// Revisión 2026-12-10: todas las rutas del catálogo público compartían el
// contador /api/public/catalogo (20/min); ver el catálogo dejaba sin cupo
// para mandar el pedido.
describe("rate limit del catálogo público", () => {
  it("cada subruta tiene su propio contador, sin el slug", () => {
    expect(rutaRateLimit("/api/public/catalogo/taller-a/cotizar")).toBe("/api/public/catalogo/*/cotizar")
    expect(rutaRateLimit("/api/public/catalogo/taller-b/cotizar")).toBe("/api/public/catalogo/*/cotizar")
    expect(rutaRateLimit("/api/public/catalogo/taller-a/view")).toBe("/api/public/catalogo/*/view")
    expect(rutaRateLimit("/api/public/catalogo/taller-a/items/1/bundle")).toBe("/api/public/catalogo/*/items")
    expect(rutaRateLimit("/api/public/catalogo/taller-a")).toBe("/api/public/catalogo/*/")
  })

  it("el resto de las rutas sigue con los 4 primeros segmentos", () => {
    expect(rutaRateLimit("/api/public/tenant/x")).toBe("/api/public/tenant")
    expect(rutaRateLimit("/api/ordenes/123/avances")).toBe("/api/ordenes/123")
  })

  it("lecturas con más cupo que escrituras", () => {
    expect(getApiRateLimit("/api/public/catalogo/t/items").max).toBe(60)
    expect(getApiRateLimit("/api/public/catalogo/t/view").max).toBe(60)
    expect(getApiRateLimit("/api/public/catalogo/t/cotizar").max).toBe(20)
    expect(getApiRateLimit("/api/public/catalogo/t/upload").max).toBe(20)
    expect(getApiRateLimit("/api/public/catalogo/t/cupon/validar").max).toBe(20)
    expect(getApiRateLimit("/api/public/cotizaciones/tok").max).toBe(20)
  })
})

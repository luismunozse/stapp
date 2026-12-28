/** Las rutas que emiten el presupuesto tienen que pedirle el diagnóstico a la orden; sin la columna sale vacío y nadie se entera. */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"

describe("rutas que emiten el presupuesto", () => {
  it.each([
    "app/api/cotizaciones/[id]/pdf/route.ts",
    "app/api/cotizaciones/[id]/enviar/route.ts",
    "app/api/public/cotizaciones/[token]/route.ts",
    "app/api/public/cotizaciones/[token]/pdf/route.ts",
  ])("%s pide el diagnóstico de la orden", (ruta) => {
    expect(readFileSync(ruta, "utf8")).toMatch(/ordenes_servicio!cotizaciones_orden_id_fkey \([^(]*\bdiagnostico\b/)
  })
})

import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync } from "fs"
import { join } from "path"

// Revisión del catálogo 2026-12-10: el cupón quedaba solo en cupon_descuento,
// que no lee nadie, y editar o convertir la cotización en venta lo borraba.
const MIGRATIONS_DIR = join(process.cwd(), "supabase/migrations")

function ultimaDefinicion(fn: string): { archivo: string; sql: string } {
  const archivos = readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  let ultimo: { archivo: string; sql: string } | null = null
  for (const archivo of archivos) {
    const sql = readFileSync(join(MIGRATIONS_DIR, archivo), "utf8")
    if (sql.includes(`CREATE OR REPLACE FUNCTION ${fn}`)) ultimo = { archivo, sql }
  }
  if (!ultimo) throw new Error(`No se encontró ${fn}`)
  return ultimo
}

describe("crear_cotizacion_publica_atomica — el cupón queda como descuento", () => {
  const { archivo, sql } = ultimaDefinicion("crear_cotizacion_publica_atomica")

  it("la versión vigente es la 434 o posterior", () => {
    expect(parseInt(archivo, 10)).toBeGreaterThanOrEqual(434)
  })

  // adjuntos es TEXT[] en prod (156) y no hay cast jsonb → text[]: desde la 198
  // cada pedido del catálogo fallaba al insertar las líneas (arreglado en la 435).
  it("convierte los adjuntos del pedido (JSONB) a TEXT[] al insertar las líneas", () => {
    expect(sql).not.toMatch(/COALESCE\(v_item->'adjuntos', '\[\]'::jsonb\)/)
    expect(sql).toMatch(/ARRAY\(\s*SELECT jsonb_array_elements_text\(/)
  })

  it("guarda el cupón como descuento global fijo por el monto aplicado", () => {
    expect(sql).toMatch(/CASE WHEN v_descuento > 0 THEN 'fijo' ELSE 'porcentaje' END,\s*\n\s*v_descuento,\s*\n\s*v_cupon_id,/)
  })

  it("mantiene los permisos: solo service_role", () => {
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION crear_cotizacion_publica_atomica(JSONB, JSONB, JSONB, TEXT) FROM anon;")
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION crear_cotizacion_publica_atomica(JSONB, JSONB, JSONB, TEXT) TO service_role;")
  })

  it.skipIf(!archivo.startsWith("434_"))("el backfill solo toca cotizaciones cuyo total todavía tiene el cupón descontado", () => {
    expect(sql).toMatch(/UPDATE cotizaciones[\s\S]*origen = 'CATALOGO_PUBLICO'[\s\S]*ABS\(total - \(GREATEST\(0, subtotal - cupon_descuento\) \+ COALESCE\(iva, 0\)\)\) < 0\.01/)
  })
})

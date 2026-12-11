import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import { join } from "path"

// Revisión del catálogo 2026-12-10: un pedido anónimo reservaba todo el stock
// y el cupón de una solicitud rechazada o borrada nunca se devolvía.
const sql = readFileSync(
  join(process.cwd(), "supabase/migrations/436_catalogo_tope_unidades_y_devolucion_cupon.sql"),
  "utf8",
)

describe("migración 436", () => {
  it("agrega el tope por producto con default 20 y rango acotado", () => {
    expect(sql).toMatch(/max_unidades_por_producto INTEGER NOT NULL DEFAULT 20/)
    expect(sql).toMatch(/BETWEEN 1 AND 9999/)
  })

  it("devuelve el cupón en rechazo o borrado, una sola vez", () => {
    expect(sql).toMatch(/BEFORE UPDATE ON cotizaciones/)
    expect(sql).toMatch(/NEW\.cupon_devuelto_at IS NULL/)
    expect(sql).toMatch(/NEW\.cupon_devuelto_at := NOW\(\)/)
    expect(sql).toMatch(/GREATEST\(0, usos_actuales - 1\)/)
    expect(sql).toMatch(/'RECHAZADA'/)
    expect(sql).toMatch(/NEW\.deleted_at IS NOT NULL AND OLD\.deleted_at IS NULL/)
  })

  it("trae rollback y probes", () => {
    const rb = readFileSync(join(process.cwd(), "supabase/migrations/rollback/436_rollback.sql"), "utf8")
    expect(rb).toMatch(/DROP TRIGGER IF EXISTS cotizaciones_devolver_cupon_catalogo/)
    const pr = readFileSync(join(process.cwd(), "supabase/migrations/verify/436_probes.sql"), "utf8")
    expect(pr).toMatch(/ROLLBACK;\s*$/)
  })
})

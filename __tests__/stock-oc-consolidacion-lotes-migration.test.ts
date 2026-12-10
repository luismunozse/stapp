import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

const leer = (p: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", p), "utf8")
const m424 = leer("424_stock_oc_consolidacion_lotes.sql")
const rb424 = leer("rollback/424_rollback.sql")

const fn = (sql: string, nombre: string, fin = "$$ LANGUAGE plpgsql;") => {
  const desde = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nombre}(`)
  expect(desde).toBeGreaterThan(-1)
  return sql.slice(desde, sql.indexOf(fin, desde))
}

describe("migración 424: stock en recepción de OC, consolidación y lotes vencidos", () => {
  it("recibir_orden_compra: sinVincular gana sobre el vínculo guardado", () => {
    const f = fn(m424, "recibir_orden_compra")
    expect(f).toMatch(/IF COALESCE\(\(v_item->>'sinVincular'\)::BOOLEAN, false\) THEN\s+v_inv_id := NULL;\s+ELSE\s+v_inv_id := COALESCE\(v_item->>'inventarioId', v_ioc\.inventario_id\);/)
  })

  it("recibir_orden_compra: RECIBIDA solo si ninguna línea quedó corta", () => {
    const f = fn(m424, "recibir_orden_compra")
    expect(f).not.toMatch(/IF v_total_recibida >= v_total_pedida THEN/)
    expect(f).toMatch(/IF NOT EXISTS \(\s+SELECT 1 FROM items_orden_compra\s+WHERE orden_compra_id = p_oc_id\s+AND cantidad_recibida < cantidad_pedida\s+\) THEN\s+v_nuevo_estado := 'RECIBIDA';/)
    expect(f).toMatch(/ELSIF v_total_recibida > 0 THEN\s+v_nuevo_estado := 'RECIBIDA_PARCIAL';/)
  })

  it("consolidate_inventario_items mueve el detalle por depósito y vacía el del origen", () => {
    const f = fn(m424, "consolidate_inventario_items")
    expect(f).toMatch(/INSERT INTO inventario_depositos[\s\S]*SELECT p_target_id, deposito_id, stock, 0, v_org_id[\s\S]*ON CONFLICT \(inventario_id, deposito_id\)\s+DO UPDATE SET stock = inventario_depositos\.stock \+ EXCLUDED\.stock/)
    expect(f).toMatch(/UPDATE inventario_depositos\s+SET stock = 0, stock_reservado = 0, updated_at = NOW\(\)\s+WHERE inventario_id = p_source_id;/)
  })

  it("marcar_lotes_vencidos no descuenta lo que cubren los otros lotes activos", () => {
    const f = fn(m424, "marcar_lotes_vencidos", "$$;")
    expect(f).toMatch(/v_descontar := LEAST\(v_lote\.cantidad_actual, GREATEST\(v_stock_anterior - v_otros_lotes, 0\)\);/)
    expect(f).toMatch(/estado = 'ACTIVO'\s+AND id <> v_lote\.id;/)
    expect(f).not.toMatch(/-v_lote\.cantidad_actual/)
    expect(f).toMatch(/v_lote\.inventario_id, 'AJUSTE', -v_descontar,/)
  })

  it("el rollback repone las tres definiciones anteriores", () => {
    expect(fn(rb424, "recibir_orden_compra")).toBe(fn(leer("313_recibir_oc_integridad.sql"), "recibir_orden_compra"))
    expect(fn(rb424, "consolidate_inventario_items")).toBe(fn(leer("123_consolidate_inventario_duplicates.sql"), "consolidate_inventario_items"))
    expect(fn(rb424, "marcar_lotes_vencidos", "$$;")).toBe(fn(leer("383_marcar_lotes_vencidos_por_org.sql"), "marcar_lotes_vencidos", "$$;"))
  })
})

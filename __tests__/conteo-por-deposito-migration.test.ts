import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

const leer = (p: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", p), "utf8")
const m170 = leer("170_conteos_inventario.sql")
const m423 = leer("423_conteo_por_deposito_stock_total.sql")
const rb423 = leer("rollback/423_rollback.sql")

const fn = (sql: string) => {
  const desde = sql.indexOf("CREATE OR REPLACE FUNCTION finalizar_conteo(")
  return sql.slice(desde, sql.indexOf("$$ LANGUAGE plpgsql;", desde))
}

describe("migración 423: finalizar un conteo por depósito no pisa el stock total", () => {
  const nueva = fn(m423)

  it("ya no asigna lo contado directo al stock total", () => {
    expect(fn(m170)).toMatch(/UPDATE inventario\s+SET stock = v_item\.stock_contado/)
    expect(nueva).not.toMatch(/UPDATE inventario\s+SET stock = v_item\.stock_contado/)
    expect(nueva).toMatch(/v_stock_nuevo := GREATEST\(v_stock_actual \+ v_delta, 0\)/)
    expect(nueva).toMatch(/UPDATE inventario\s+SET stock = v_stock_nuevo/)
  })

  it("con depósito: lleva ESE depósito a lo contado y mueve el total por la diferencia", () => {
    const rama = nueva.slice(nueva.indexOf("IF v_conteo.deposito_id IS NOT NULL THEN"), nueva.indexOf("ELSE\n        -- Conteo global"))
    expect(rama).toMatch(/FROM inventario_depositos[\s\S]*deposito_id = v_conteo\.deposito_id\s+FOR UPDATE/)
    expect(rama).toMatch(/v_delta := v_item\.stock_contado - v_stock_deposito/)
    expect(rama).toMatch(/UPDATE inventario_depositos\s+SET stock = v_item\.stock_contado,\s+stock_reservado = LEAST\(stock_reservado, v_item\.stock_contado\)/)
  })

  it("conteo global: el detalle por depósito acompaña al total", () => {
    const rama = nueva.slice(nueva.indexOf("-- Conteo global"), nueva.indexOf("IF v_delta = 0 THEN"))
    expect(rama).toMatch(/v_delta := v_item\.stock_contado - v_stock_actual/)
    expect(rama).toMatch(/incrementar_stock_deposito\(v_item\.inventario_id, v_conteo\.organization_id, NULL, v_delta\)/)
    expect(rama).toMatch(/descontar_stock_deposito\(v_item\.inventario_id, v_conteo\.organization_id, NULL, -v_delta, false\)/)
  })

  it("el movimiento registra el antes y el después del total", () => {
    expect(nueva).toMatch(/v_stock_nuevo - v_stock_actual,\s+v_stock_actual, v_stock_nuevo,/)
  })

  it("el rollback es la función de la 170", () => {
    expect(fn(rb423)).toBe(fn(m170))
  })
})

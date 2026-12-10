import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

const leer = (p: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", p), "utf8")
const fn = (sql: string) => {
  const desde = sql.indexOf("CREATE OR REPLACE FUNCTION editar_venta_atomica(")
  expect(desde).toBeGreaterThan(-1)
  return sql.slice(desde, sql.indexOf("$$ LANGUAGE plpgsql", desde))
}

describe("migración 426: editar una venta no vende stock reservado", () => {
  const vieja = fn(leer("412_multimoneda_ventas.sql"))
  const nueva = fn(leer("426_editar_venta_respeta_reservas.sql"))

  it("valida contra stock - stock_reservado", () => {
    expect(nueva).toContain("SELECT stock - GREATEST(COALESCE(stock_reservado, 0), 0), nombre INTO v_inv_stock, v_inv_nombre")
    expect(vieja).toContain("SELECT stock, nombre INTO v_inv_stock, v_inv_nombre")
  })

  it("es la 412 con solo esa lectura cambiada", () => {
    const sinCambio = nueva.replace(
      /    -- 426: lo vendible[\s\S]*?SELECT stock - GREATEST\(COALESCE\(stock_reservado, 0\), 0\), nombre INTO/,
      "    SELECT stock, nombre INTO"
    )
    expect(sinCambio).toBe(vieja)
  })

  it("el rollback repone la definición de la 412", () => {
    expect(fn(leer("rollback/426_rollback.sql"))).toBe(vieja)
  })
})

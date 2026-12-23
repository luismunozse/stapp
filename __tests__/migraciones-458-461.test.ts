import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

// Lo que hacen en la base lo prueban verify/458 a 461_probes.sql.
const leer = (p: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", p), "utf8").replace(/\r/g, "")
const cuerpo = (sql: string, nombre: string) => {
  const m = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION (?:public\\.)?${nombre}\\b[\\s\\S]*?AS (\\$\\w*\\$)([\\s\\S]*?)\\1`))
  if (!m) throw new Error(`No está ${nombre}`)
  return m[2]
}

describe("migraciones 458 a 461", () => {
  it("cada rollback vuelve a la función anterior", () => {
    expect(cuerpo(leer("rollback/458_rollback.sql"), "finalizar_conteo")).toBe(
      cuerpo(leer("423_conteo_por_deposito_stock_total.sql"), "finalizar_conteo")
    )
    expect(cuerpo(leer("rollback/460_rollback.sql"), "registrar_devolucion_nucleo")).toBe(
      cuerpo(leer("445_reclamos_venta_resolver.sql"), "registrar_devolucion_nucleo")
    )
    expect(cuerpo(leer("rollback/460_rollback.sql"), "devolucion_unit_net")).toBe(
      cuerpo(leer("272_devolucion_monto_neto.sql"), "devolucion_unit_net")
    )
  })

  it("finalizar un conteo aplica la diferencia hallada, no lo contado", () => {
    const fn = cuerpo(leer("458_conteo_conserva_ventas_posteriores.sql"), "finalizar_conteo")
    expect(fn.match(/WHEN v_item\.foto_al_contar\s+THEN GREATEST\(v_item\.diferencia, -/g)).toHaveLength(2)
    expect(fn).not.toMatch(/SET stock = v_item\.stock_contado/)
  })

  it("el total y cada línea de la devolución salen de la misma cuenta", () => {
    const fn = cuerpo(leer("460_devolucion_iva_por_linea.sql"), "registrar_devolucion_nucleo")
    expect(fn).toMatch(/SUM\(devolucion_unit_net\(iv\.id, p_venta_id\) \* iv\.cantidad\)/)
  })

  it("un repuesto en una orden entregada descuenta en vez de reservar", () => {
    const fn = cuerpo(leer("461_repuesto_en_orden_entregada_descuenta.sql"), "add_repuesto_inventario")
    const entregada = fn.slice(fn.indexOf("IF v_estado IN ('ENTREGADO'"), fn.indexOf("ELSIF v_estado = 'CANCELADO'"))
    expect(entregada).toContain("SET stock = stock - p_cantidad")
    expect(entregada).not.toContain("stock_reservado")
  })
})

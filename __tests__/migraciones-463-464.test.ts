import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

// Lo que hacen en la base lo prueba verify/463_probes.sql.
const leer = (p: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", p), "utf8").replace(/\r/g, "")
const cuerpo = (sql: string, nombre: string) => {
  const m = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION (?:public\\.)?${nombre}\\b[\\s\\S]*?AS (\\$\\w*\\$)([\\s\\S]*?)\\1`))
  if (!m) throw new Error(`No está ${nombre}`)
  return m[2]
}

describe("migraciones 463 y 464", () => {
  it.each([
    ["reservar_items_cotizacion", "388_entrega_idempotente_y_reservas_cotizacion.sql"],
    ["add_repuesto_inventario", "461_repuesto_en_orden_entregada_descuenta.sql"],
    ["consumir_reservas_orden", "431_reservas_orden_reactivar_y_consumo_parcial.sql"],
    ["liberar_reservas_orden", "431_reservas_orden_reactivar_y_consumo_parcial.sql"],
    ["remove_repuesto_inventario", "284_editar_cantidad_repuesto.sql"],
  ])("el rollback de la 463 vuelve a %s como estaba", (funcion, origen) => {
    expect(cuerpo(leer("rollback/463_rollback.sql"), funcion)).toBe(cuerpo(leer(origen), funcion))
  })

  it("entregar, cancelar y eliminar una orden sueltan lo que apartó su presupuesto", () => {
    const sql = leer("463_presupuesto_no_deja_stock_reservado.sql")
    for (const funcion of ["consumir_reservas_orden", "liberar_reservas_orden", "trg_soltar_reservas_orden_eliminada"]) {
      expect(cuerpo(sql, funcion)).toContain("soltar_reservas_presupuestos_orden(")
    }
  })

  it("la 464 cambia el stock de un solo producto", () => {
    const sql = leer("464_soltar_reservas_de_ordenes_cerradas.sql")
    expect(sql.match(/SET stock\s*=/g)).toHaveLength(2) // el total y su depósito
    expect(sql).toMatch(/v_unico\s+CONSTANT TEXT := 'c6a75112207dabb04fc1d217f'/)
  })
})

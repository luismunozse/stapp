// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "fs"
import { join } from "path"
import { collapse, stripComments } from "./helpers/sql-text"

// Migration 455 (multimoneda S7): recotizar_cotizacion, the rate an order inherits from its
// presupuesto and the cost snapshot of foreign items. Pinned by text: CI has no Postgres
// (verify/455_probes.sql covers the runtime).
const MIG = join(process.cwd(), "supabase/migrations")
const read = (p: string) => readFileSync(join(MIG, p), "utf8").replace(/\r\n/g, "\n")
const NOMBRE = "455_multimoneda_s7_presupuestos.sql"
const SQL = read(NOMBRE)
const RB = read("rollback/455_rollback.sql")
const PR = read("verify/455_probes.sql")

const FIN = "$$ LANGUAGE plpgsql;"
/** Body of the last CREATE of `nombre` in `texto`, without comments and with collapsed whitespace. */
const cuerpo = (texto: string, nombre: string) => {
  const a = texto.lastIndexOf(`CREATE OR REPLACE FUNCTION ${nombre}(`)
  expect(a, nombre).toBeGreaterThanOrEqual(0)
  return collapse(stripComments(texto.slice(a, texto.indexOf(FIN, a) + FIN.length)))
}

describe("455: archivo", () => {
  it("no abre transacción, espera poco por los locks y no toca tablas ni datos", () => {
    const limpio = stripComments(SQL)
    expect(limpio).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/m)
    expect(limpio).toContain("SET LOCAL lock_timeout = '3s'")
    expect(limpio).not.toMatch(/\b(ALTER|DROP|CREATE)\s+TABLE\b/i)
    expect(limpio).not.toMatch(/\bDROP\s+FUNCTION\b/i)
  })
  it("los probes abren y revierten su transacción", () => {
    expect(PR).toMatch(/^BEGIN;$/m)
    expect(PR.trimEnd().endsWith("ROLLBACK;")).toBe(true)
    expect(PR).not.toMatch(/^COMMIT;/m)
  })
  it("las funciones nuevas o redefinidas para RPC quedan solo para service_role", () => {
    expect(SQL).toMatch(/REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated/)
    expect(SQL).toMatch(/GRANT EXECUTE ON FUNCTION %s TO service_role/)
    expect(SQL).toContain("p.proname IN ('recotizar_cotizacion', 'asegurar_tipo_cambio_orden')")
  })
})

describe("455: recotizar_cotizacion", () => {
  const f = cuerpo(SQL, "recotizar_cotizacion")
  it("bloquea el presupuesto y solo acepta los que siguen abiertos", () => {
    expect(f).toMatch(/FROM cotizaciones WHERE id = p_cotizacion_id AND organization_id = p_organization_id AND deleted_at IS NULL FOR UPDATE/)
    expect(f).toContain("NOT IN ('BORRADOR', 'ENVIADA')")
    for (const c of ["venta_id", "convertida_a_orden_id", "reemplazada_por"]) expect(f).toContain(`v_cot.${c} IS NOT NULL`)
  })
  it("deja constancia como COTIZACION y no recalcula el costo", () => {
    expect(f).toContain("INSERT INTO recotizaciones")
    expect(f).toContain("'COTIZACION', p_cotizacion_id")
    expect(f).not.toContain("costo_unitario")
  })
})

describe("455: funciones redefinidas", () => {
  it("asegurar_tipo_cambio_orden es la de la 443 más el presupuesto de origen", () => {
    const nueva = cuerpo(SQL, "asegurar_tipo_cambio_orden")
    const agregado = / AND NOT EXISTS \( SELECT 1 FROM cotizaciones c JOIN items_cotizacion i .*? i\.moneda_origen IS NOT NULL\)/
    expect(nueva).toMatch(agregado)
    expect(nueva.replace(agregado, "")).toBe(cuerpo(read("443_multimoneda_s6_ordenes.sql"), "asegurar_tipo_cambio_orden"))
  })
  it("el costo de un artículo en divisa nunca es el precio de compra crudo", () => {
    expect(cuerpo(SQL, "snapshot_costo_items_cotizacion")).toContain("ROUND(i.precio_compra * ic.tipo_cambio, 2)")
    expect(cuerpo(SQL, "snapshot_costo_item_nuevo")).toContain("ROUND(v_precio * NEW.tipo_cambio, 2)")
  })
  it.each([
    ["asegurar_tipo_cambio_orden", "443_multimoneda_s6_ordenes.sql"],
    ["snapshot_costo_items_cotizacion", "182_costo_items_cotizacion.sql"],
    ["snapshot_costo_item_nuevo", "183_trigger_cotizacion_insert.sql"],
  ])("el rollback restaura %s desde su última definición anterior", (nombre, archivo) => {
    const definiciones = readdirSync(MIG)
      .filter((a) => a.endsWith(".sql") && a < NOMBRE)
      .filter((a) => new RegExp(`CREATE OR REPLACE FUNCTION (public\\.)?${nombre}\\(`).test(read(a)))
      .sort()
    expect(definiciones.at(-1)).toBe(archivo)
    expect(cuerpo(RB, nombre)).toBe(cuerpo(read(archivo), nombre))
  })
  it("el rollback borra la función nueva", () => {
    expect(RB).toContain("DROP FUNCTION IF EXISTS public.recotizar_cotizacion(TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB)")
  })
})

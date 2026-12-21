// @vitest-environment node
import { describe, it, expect } from "vitest"
import { collapse, readByMarker, readBySuffix, stripComments } from "./helpers/sql-text"

// Migrations are applied by hand and CI has no Postgres: this pins by text what vitest cannot
// execute. Files resolve by suffix or marker, never by number.

const migRaw = () => readBySuffix("_iva_por_producto.sql")
const rollbackRaw = () => readByMarker("rollback", "Rollback de 451 (IVA por producto)")
const probesRaw = () => readByMarker("verify", "Verificacion de 451 (IVA por producto)")
const m433 = () => readBySuffix("_cortes_de_dia_en_zona_de_la_org.sql")
const m426 = () => readBySuffix("_editar_venta_respeta_reservas.sql")

const COLS_OLD = "costo_unitario_snapshot, moneda_origen, precio_origen, tipo_cambio ) VALUES ("
const COLS_NEW = "costo_unitario_snapshot, moneda_origen, precio_origen, tipo_cambio, iva_tasa ) VALUES ("
const IVA_VALUE = "NULLIF(v_item->>'ivaTasa', '')::DECIMAL"

/** Collapsed text of a function from its CREATE up to the next statement that is not part of it. */
function fnText(raw: string, name: string): string {
  const sql = collapse(raw)
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`)
  if (i < 0) throw new Error(`${name} not found`)
  const rest = sql.slice(i)
  const next = rest.slice(1).search(/CREATE OR REPLACE FUNCTION |ALTER TABLE /)
  return next < 0 ? rest : rest.slice(0, next + 1).trim()
}
const CREAR = "public.crear_venta_atomica"
const EDITAR = "editar_venta_atomica"

/** Removes the iva_tasa column and its value, leaving the pre-451 text. */
const sinIva = (sql: string) =>
  sql.replace(COLS_NEW, COLS_OLD).replace(`, ${IVA_VALUE} ) RETURNING`, " ) RETURNING")

describe("451: hygiene", () => {
  it("starts with SET LOCAL lock_timeout and opens no transaction", () => {
    expect(collapse(migRaw()).startsWith("SET LOCAL lock_timeout = '3s';")).toBe(true)
    expect(stripComments(migRaw())).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
  })

  it("adds the three columns idempotently", () => {
    const sql = collapse(migRaw())
    expect(sql).toMatch(/ALTER TABLE inventario ADD COLUMN IF NOT EXISTS iva_tasa NUMERIC NULL CONSTRAINT inventario_iva_tasa_check CHECK \(iva_tasa IS NULL OR \(iva_tasa >= 0 AND iva_tasa <= 100\)\);/)
    expect(sql).toContain("ALTER TABLE items_venta ADD COLUMN IF NOT EXISTS iva_tasa NUMERIC NULL;")
    expect(sql).toContain("ALTER TABLE comprobantes_fiscales ADD COLUMN IF NOT EXISTS iva_desglose JSONB NULL;")
  })

  it("the iva_desglose comment describes the stored shape", () => {
    const sql = collapse(migRaw())
    expect(sql).toContain("COMMENT ON COLUMN comprobantes_fiscales.iva_desglose IS 'Iva[] enviado a ARCA al emitir, como [{ alicuota, neto, iva }]")
    expect(sql).not.toContain("(Id, BaseImp, Importe)")
  })
})

describe("451: the sale RPCs persist ivaTasa", () => {
  for (const [name, source, label] of [
    [CREAR, m433, "433"],
    [EDITAR, m426, "426"],
  ] as const) {
    it(`${name} lists iva_tasa in the items_venta INSERT with the ivaTasa value`, () => {
      const f = fnText(migRaw(), name)
      expect(f).toContain(COLS_NEW)
      expect(f).toContain(`${IVA_VALUE} ) RETURNING id INTO v_item_id;`)
    })

    it(`${name} is identical to ${label} except for that column`, () => {
      expect(sinIva(fnText(migRaw(), name))).toBe(fnText(source(), name))
    })
  }
})

describe("451: rollback and probes", () => {
  it("rollback restores the 433/426 bodies and drops the columns", () => {
    const sql = collapse(rollbackRaw())
    expect(sql.startsWith("SET LOCAL lock_timeout = '3s';")).toBe(true)
    expect(fnText(rollbackRaw(), CREAR)).toBe(fnText(m433(), CREAR))
    expect(fnText(rollbackRaw(), EDITAR)).toBe(fnText(m426(), EDITAR))
    expect(sql).not.toContain("'ivaTasa'")
    expect(sql).toContain("ALTER TABLE comprobantes_fiscales DROP COLUMN IF EXISTS iva_desglose;")
    expect(sql).toContain("ALTER TABLE items_venta DROP COLUMN IF EXISTS iva_tasa;")
    expect(sql).toContain("ALTER TABLE inventario DROP COLUMN IF EXISTS iva_tasa;")
  })

  it("probes check the columns and that both functions accept ivaTasa", () => {
    const sql = collapse(probesRaw())
    expect(sql).toContain("table_name = 'inventario' AND column_name = 'iva_tasa'")
    expect(sql).toContain("table_name = 'items_venta' AND column_name = 'iva_tasa'")
    expect(sql).toContain("table_name = 'comprobantes_fiscales' AND column_name = 'iva_desglose'")
    expect(sql).toContain("proname IN ('crear_venta_atomica', 'editar_venta_atomica')")
    expect(sql).toContain("prosrc LIKE '%v_item->>''ivaTasa''%'")
  })
})

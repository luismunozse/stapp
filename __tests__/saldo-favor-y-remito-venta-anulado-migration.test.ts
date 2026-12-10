// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import { join } from "path"
import { formatVenta } from "@/lib/db-utils"

// Las migraciones se aplican a mano y no hay Postgres en CI: este test fija por
// texto lo que la 432 promete y que el rollback restaura la 268 tal cual.
const leer = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8")
const SQL = leer("supabase/migrations/432_saldo_favor_fantasma_y_remito_venta_anulado.sql")
const ROLLBACK = leer("supabase/migrations/rollback/432_rollback.sql")
const M268 = leer("supabase/migrations/268_cuenta_corriente_sucursal_writers.sql")

const sinComentarios = (s: string) => s.replace(/--[^\n]*/g, "")
const CODIGO = sinComentarios(SQL)

const funcion = (s: string) => {
  const m = s.match(/CREATE OR REPLACE FUNCTION pagar_fiado_cuenta_corriente\([\s\S]*?\n\$\$ LANGUAGE plpgsql;/)
  if (!m) throw new Error("pagar_fiado_cuenta_corriente no encontrada")
  return m[0]
}

describe("migración 432, parte 1: pagar_fiado con tope", () => {
  const F = funcion(SQL)

  it("misma firma que la 268 (CREATE OR REPLACE, sin DROP)", () => {
    const firma = (s: string) => s.slice(0, s.indexOf(") RETURNS JSONB"))
    expect(firma(F)).toBe(firma(funcion(M268)))
    expect(CODIGO).not.toMatch(/DROP FUNCTION/i)
    expect(F).toContain(") RETURNS JSONB AS $$")
  })

  it("no cambia permisos ni pasa a SECURITY DEFINER", () => {
    expect(CODIGO).not.toMatch(/\bGRANT\b|\bREVOKE\b/)
    expect(F).not.toMatch(/SECURITY DEFINER/)
  })

  it("bloquea el cliente antes de leer la deuda", () => {
    const lock = F.indexOf("FOR UPDATE")
    const deuda = F.indexOf("INTO v_deuda")
    expect(lock).toBeGreaterThan(-1)
    expect(deuda).toBeGreaterThan(lock)
  })

  it("la deuda es la de esa referencia y ese cliente: CARGO no revertidos + PAGO + AJUSTE", () => {
    expect(F).toMatch(/cc\.organization_id = p_org_id/)
    expect(F).toMatch(/cc\.cliente_id = p_cliente_id/)
    expect(F).toMatch(/cc\.referencia_tipo = p_referencia_tipo/)
    expect(F).toMatch(/cc\.referencia_id = p_referencia_id/)
    expect(F).toMatch(/\(cc\.tipo = 'CARGO' AND cc\.revertido_at IS NULL\)/)
    expect(F).toMatch(/cc\.tipo IN \('PAGO', 'AJUSTE'\)/)
    // USO (saldo a favor gastado) y DEVOLUCION no son fiado.
    expect(F).not.toMatch(/'USO'|'DEVOLUCION'/)
    expect(F).toMatch(/GREATEST\(-COALESCE\(SUM\(cc\.monto\), 0\), 0\)/)
  })

  it("acredita LEAST(monto, deuda) y sin deuda no inserta movimiento", () => {
    expect(F).toMatch(/v_aplicado := LEAST\(v_monto, v_deuda\)/)
    const corte = F.indexOf("IF v_aplicado <= 0 THEN")
    const insert = F.indexOf("INSERT INTO cuenta_corriente")
    expect(corte).toBeGreaterThan(-1)
    expect(insert).toBeGreaterThan(corte)
    expect(F.slice(corte, insert)).toMatch(/RETURN jsonb_build_object/)
    expect(F).toMatch(/'PAGO', v_aplicado, v_nuevo_saldo/)
    expect(F).toMatch(/v_nuevo_saldo := COALESCE\(v_saldo_actual, 0\) \+ v_aplicado/)
    expect(F).not.toMatch(/\+ p_monto/)
  })

  it("la respuesta conserva las claves de antes y suma aplicado/excedente", () => {
    for (const clave of ["'id'", "'saldoAnterior'", "'saldoNuevo'", "'aplicado'", "'excedente'"]) {
      expect(F).toContain(clave)
    }
  })

  it("el rollback restaura la definición de la 268 byte a byte", () => {
    expect(funcion(ROLLBACK)).toBe(funcion(M268))
    expect(ROLLBACK).toMatch(/COMMENT ON FUNCTION pagar_fiado_cuenta_corriente\([^)]*\) IS NULL;/)
  })
})

describe("migración 432, parte 2: un remito vigente por venta", () => {
  it("crea el índice parcial antes de soltar el UNIQUE viejo", () => {
    const indice = CODIGO.indexOf("CREATE UNIQUE INDEX IF NOT EXISTS facturas_venta_id_activa_uniq")
    const drop = CODIGO.indexOf("DROP CONSTRAINT")
    expect(indice).toBeGreaterThan(-1)
    expect(drop).toBeGreaterThan(indice)
    expect(CODIGO).toMatch(
      /ON facturas \(venta_id\)\s+WHERE venta_id IS NOT NULL AND estado_pago <> 'ANULADA';/
    )
  })

  it("chequea duplicados vigentes antes (los anulados repetidos no cuentan)", () => {
    const pre = CODIGO.indexOf("HAVING COUNT(*) > 1")
    expect(pre).toBeGreaterThan(-1)
    expect(pre).toBeLessThan(CODIGO.indexOf("CREATE UNIQUE INDEX"))
    expect(CODIGO).toMatch(/WHERE venta_id IS NOT NULL AND estado_pago::text <> 'ANULADA'/)
  })

  it("suelta el UNIQUE por definición, no por nombre, y deja un índice común", () => {
    expect(CODIGO).toContain("pg_get_constraintdef(oid) = 'UNIQUE (venta_id)'")
    expect(CODIGO).toContain("contype = 'u'")
    expect(CODIGO).toContain("CREATE INDEX IF NOT EXISTS facturas_venta_id_idx ON facturas (venta_id)")
    expect(CODIGO).toContain("NOTIFY pgrst, 'reload schema'")
  })

  it("no toca la parte de órdenes (418)", () => {
    expect(CODIGO).not.toMatch(/orden_id/)
  })

  it("el rollback vuelve al UNIQUE y borra los índices nuevos", () => {
    expect(ROLLBACK).toContain("ADD CONSTRAINT facturas_venta_id_key UNIQUE (venta_id)")
    expect(ROLLBACK).toContain("DROP INDEX IF EXISTS facturas_venta_id_activa_uniq")
    expect(ROLLBACK).toContain("DROP INDEX IF EXISTS facturas_venta_id_idx")
  })
})

describe("formatVenta: facturaId es el remito vigente", () => {
  const base = { total: "100", monto_abonado: "0" }

  it("ignora los remitos anulados", () => {
    expect(formatVenta({ ...base, facturas: [{ id: "f1", estado_pago: "ANULADA" }] })!.facturaId).toBeNull()
    expect(formatVenta({ ...base, facturas: { id: "f1", estado_pago: "ANULADA" } })!.facturaId).toBeNull()
  })

  it("devuelve el vigente aunque haya anulados antes", () => {
    const venta = {
      ...base,
      facturas: [
        { id: "f1", estado_pago: "ANULADA" },
        { id: "f2", estado_pago: "PENDIENTE" },
      ],
    }
    expect(formatVenta(venta)!.facturaId).toBe("f2")
  })

  it("sin estado_pago en el select, cualquier remito cuenta (como antes)", () => {
    expect(formatVenta({ ...base, facturas: { id: "f1" } })!.facturaId).toBe("f1")
    expect(formatVenta({ ...base, facturas: null })!.facturaId).toBeNull()
  })
})

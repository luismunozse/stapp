import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { OBS_COBRO_SENA, OBS_ESPEJO_SENA } from "@/lib/caja-observaciones"
import { CORTE_COBROS_NUEVOS } from "@/lib/facturacion/pagos-remito"

const leer = (p: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", p), "utf8")
const m430 = leer("430_cobros_orden_pendientes.sql")
const rb430 = leer("rollback/430_rollback.sql")

const fn = (sql: string, nombre: string, fin = "$$ LANGUAGE plpgsql;") => {
  const desde = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nombre}(`)
  expect(desde).toBeGreaterThan(-1)
  return sql.slice(desde, sql.indexOf(fin, desde))
}

describe("migración 430: total_cobrado_orden suma los cobros nuevos (auditoría 2.3)", () => {
  const f = fn(m430, "total_cobrado_orden", "$$ LANGUAGE sql STABLE;")

  it("conserva la exclusión de la seña anulada de la 425", () => {
    expect(f).toContain(`p.observaciones = '${OBS_ESPEJO_SENA}'`)
    expect(f).toContain(`s.observaciones = '${OBS_COBRO_SENA}'`)
    expect(f).toMatch(/AND s\.anulado = TRUE\)\s+AND NOT EXISTS \(SELECT 1 FROM cobros_orden s[\s\S]*AND s\.anulado = FALSE\)/)
    expect(f).toContain("f.estado_pago::text <> 'ANULADA'")
  })

  it("los cobros posteriores al último pago del remito y a la 345 se suman al GREATEST", () => {
    expect(f).toMatch(/GREATEST\(MAX\(COALESCE\(fecha, 'infinity'::timestamptz\)\),\s+TIMESTAMPTZ '2026-10-12 00:00:00-03'\) AS desde/)
    expect(f).toMatch(/FILTER \(WHERE c\.created_at > r\.desde\)/)
    expect(f).toContain("c.anulado = FALSE")
    expect(f).toMatch(/SELECT GREATEST\(cobros\.total - cobros\.nuevos, remito\.pagado\) \+ cobros\.nuevos/)
  })

  it("el corte es el mismo instante que usa el historial del remito", () => {
    expect(new Date(CORTE_COBROS_NUEVOS).toISOString()).toBe(new Date("2026-10-12T00:00:00-03:00").toISOString())
  })
})

describe("migración 430: deuda de orden saldada en la cuenta corriente (auditoría 3.4)", () => {
  const saldar = fn(m430, "saldar_ordenes_cuenta_corriente")

  it("solo mira órdenes con CARGO vivo y pendiente, y su deuda no pasa del CARGO", () => {
    expect(saldar).toContain("cc.tipo            = 'CARGO'")
    expect(saldar).toContain("cc.referencia_tipo = 'ORDEN'")
    expect(saldar).toContain("cc.revertido_at IS NULL")
    expect(saldar).toContain("o.estado_cobro IN ('PENDIENTE', 'PARCIAL')")
    expect(saldar).toContain("LEAST(ROUND(pendiente_orden(o.id), 2), -cc.monto)")
  })

  it("marca solo lo que el saldo demuestra pagado, de la orden más vieja a la más nueva", () => {
    expect(saldar).toContain("v_disponible := v_deuda - GREATEST(-COALESCE(v_saldo, 0), 0);")
    expect(saldar).toContain("ORDER BY cc.created_at, o.id")
    expect(saldar).toContain("v_aplicar := LEAST(v_orden.pendiente, v_disponible);")
  })

  it("registra un cobro de cuenta corriente sin volver a mover el saldo y recalcula", () => {
    expect(saldar).toMatch(/INSERT INTO cobros_orden[\s\S]*'CUENTA_CORRIENTE',\s+'Saldado con la cuenta corriente del cliente'/)
    expect(saldar).not.toMatch(/usar_cuenta_corriente|pagar_fiado_cuenta_corriente|UPDATE clientes/)
    expect(saldar).toContain("PERFORM recalcular_estado_cobro(v_orden.id);")
    // Bloquea el cliente y después las órdenes.
    expect(saldar.indexOf("FROM clientes")).toBeLessThan(saldar.indexOf("FOR UPDATE OF o"))
  })

  it("queda cerrada a service_role", () => {
    for (const rol of ["PUBLIC", "anon", "authenticated"]) {
      expect(m430).toContain(`REVOKE EXECUTE ON FUNCTION saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT) FROM ${rol};`)
    }
    expect(m430).toContain("GRANT EXECUTE ON FUNCTION saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT) TO service_role;")
  })

  it("el depósito es el de la 238 más el saldado", () => {
    const vieja = fn(leer("238_cuenta_corriente_sucursal_arqueo.sql"), "depositar_cuenta_corriente")
    const nueva = fn(m430, "depositar_cuenta_corriente")
    const sinCambio = nueva
      .replace("  v_saldadas JSONB;\n", "")
      .replace(/\n  -- 430: el deposito salda[^\n]*\n  v_saldadas := saldar_ordenes_cuenta_corriente\(p_org_id, p_cliente_id, p_usuario_id\);\n/, "")
      .replace(",\n    'ordenesSaldadas', v_saldadas", "")
    expect(sinCambio).toBe(vieja)
  })

  it("el cargo es el de la 268 más el saldado, solo para órdenes", () => {
    const vieja = fn(leer("268_cuenta_corriente_sucursal_writers.sql"), "cargar_deuda_cuenta_corriente")
    const nueva = fn(m430, "cargar_deuda_cuenta_corriente")
    expect(nueva).toMatch(/IF p_referencia_tipo = 'ORDEN' THEN\s+v_saldadas := saldar_ordenes_cuenta_corriente/)
    const sinCambio = nueva
      .replace("  v_saldadas JSONB := '[]'::JSONB;\n", "")
      .replace(/\n  -- 430: con saldo a favor[\s\S]*?  END IF;\n/, "")
      .replace(", 'ordenesSaldadas', v_saldadas", "")
    expect(sinCambio).toBe(vieja)
  })
})

describe("rollback 430", () => {
  it("repone las definiciones anteriores y borra la función nueva", () => {
    expect(fn(rb430, "total_cobrado_orden", "$$ LANGUAGE sql STABLE;")).toBe(
      fn(leer("425_ordenes_presupuesto_y_sena_anulada.sql"), "total_cobrado_orden", "$$ LANGUAGE sql STABLE;")
    )
    expect(fn(rb430, "depositar_cuenta_corriente")).toBe(fn(leer("238_cuenta_corriente_sucursal_arqueo.sql"), "depositar_cuenta_corriente"))
    expect(fn(rb430, "cargar_deuda_cuenta_corriente")).toBe(fn(leer("268_cuenta_corriente_sucursal_writers.sql"), "cargar_deuda_cuenta_corriente"))
    expect(rb430).toContain("DROP FUNCTION IF EXISTS saldar_ordenes_cuenta_corriente(TEXT, TEXT, TEXT);")
    // Primero se reponen las que la llaman, después se borra.
    expect(rb430.indexOf("DROP FUNCTION IF EXISTS saldar_ordenes")).toBeGreaterThan(rb430.indexOf("CREATE OR REPLACE FUNCTION cargar_deuda_cuenta_corriente("))
  })
})

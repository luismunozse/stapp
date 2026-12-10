import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { OBS_COBRO_SENA, OBS_ESPEJO_SENA } from "@/lib/caja-observaciones"

const leer = (p: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", p), "utf8")
const m425 = leer("425_ordenes_presupuesto_y_sena_anulada.sql")
const rb425 = leer("rollback/425_rollback.sql")

const fn = (sql: string, nombre: string, fin = "$$ LANGUAGE plpgsql;") => {
  const desde = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nombre}(`)
  expect(desde).toBeGreaterThan(-1)
  return sql.slice(desde, sql.indexOf(fin, desde))
}

describe("migración 425: presupuesto protegido y seña anulada", () => {
  it("la regla de sincronización es la de la 420 con SOLO el valor actual cambiado", () => {
    const vieja = fn(leer("420_repuestos_suman_al_total.sql"), "sincronizar_monto_lineas_orden")
    const nueva = fn(m425, "sincronizar_monto_lineas_orden")
    expect(nueva).toMatch(/ELSE COALESCE\(v_costo_final, NULLIF\(v_presupuesto, 0\)\)/)
    const sinCambio = nueva.replace(
      /    -- 425: una orden aprobada[\s\S]*?    END;\n/,
      "    v_valor_actual := CASE WHEN v_campo = 'presupuesto' THEN v_presupuesto ELSE v_costo_final END;\n"
    )
    expect(sinCambio).toBe(vieja)
  })

  it("total_cobrado_orden no cuenta la copia de una seña cuyo cobro fue anulado", () => {
    const f = fn(m425, "total_cobrado_orden", "$$ LANGUAGE sql STABLE;")
    expect(f).toContain(`p.observaciones = '${OBS_ESPEJO_SENA}'`)
    expect(f).toContain(`s.observaciones = '${OBS_COBRO_SENA}'`)
    expect(f).toMatch(/AND s\.anulado = TRUE\)\s+AND NOT EXISTS \(SELECT 1 FROM cobros_orden s[\s\S]*AND s\.anulado = FALSE\)/)
    expect(f).toMatch(/SELECT GREATEST\(/)
  })

  it("anular la seña deja la orden sin seña para que el remito no la copie", () => {
    const f = fn(m425, "anular_cobro_orden_atomica")
    expect(f).toContain(`IF v_cobro.observaciones = '${OBS_COBRO_SENA}'`)
    expect(f).toMatch(/UPDATE ordenes_servicio SET sena = 0\s+WHERE id = p_orden_id AND organization_id = p_org_id;/)
    expect(f.indexOf("SET sena = 0")).toBeLessThan(f.indexOf("PERFORM recalcular_estado_cobro(p_orden_id);"))
    expect(f.indexOf("SET sena = 0")).toBeGreaterThan(f.indexOf("SET anulado       = true"))
  })

  it("el rollback repone las tres definiciones anteriores", () => {
    expect(fn(rb425, "sincronizar_monto_lineas_orden")).toBe(fn(leer("420_repuestos_suman_al_total.sql"), "sincronizar_monto_lineas_orden"))
    expect(fn(rb425, "total_cobrado_orden", "$$ LANGUAGE sql STABLE;")).toBe(fn(leer("345_factura_pago_sincroniza_orden.sql"), "total_cobrado_orden", "$$ LANGUAGE sql STABLE;"))
    expect(fn(rb425, "anular_cobro_orden_atomica")).toBe(fn(leer("269_atomicos_sucursal_id.sql"), "anular_cobro_orden_atomica"))
  })
})

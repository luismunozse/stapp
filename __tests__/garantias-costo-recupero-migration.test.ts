// @vitest-environment node
import { describe, it, expect } from "vitest"
import { collapse, readByMarker, readBySuffix, stripComments } from "./helpers/sql-text"

// CI has no Postgres: this pins by text what verify/446_probes.sql checks against the real schema.
const mig = () => collapse(stripComments(readBySuffix("_garantias_costo_recupero.sql")))

describe("garantias_costo_recupero (446)", () => {
  it("la tabla nace cerrada y con la organización puesta por trigger", () => {
    expect(mig()).toContain("ALTER TABLE public.reclamos_proveedor ENABLE ROW LEVEL SECURITY;")
    expect(mig()).toContain("REVOKE ALL ON public.reclamos_proveedor FROM PUBLIC, anon, authenticated;")
    expect(mig()).toMatch(/BEFORE INSERT OR UPDATE ON public\.reclamos_proveedor FOR EACH ROW EXECUTE FUNCTION public\.reclamos_proveedor_validar\(\)/)
  })

  it("solo hay monto recuperado si el proveedor reemplazó o acreditó", () => {
    expect(mig()).toContain("CHECK (monto_recuperado >= 0 AND (monto_recuperado = 0 OR estado IN ('REEMPLAZADO', 'ACREDITADO')))")
  })

  it("el RMA no toca stock ni cuentas, y los costos son de solo lectura", () => {
    expect(mig()).not.toMatch(/(UPDATE|INSERT INTO|DELETE FROM) (public\.)?(inventario|movimientos_|proveedor|cuenta_)/)
    expect(mig()).toMatch(/FUNCTION public\.costos_garantias\([^)]*\) RETURNS JSONB LANGUAGE sql STABLE/)
    expect(mig()).toMatch(/REVOKE ALL ON FUNCTION public\.costos_garantias\([^)]*\) FROM PUBLIC, anon, authenticated;/)
  })

  it("rollback y probes", () => {
    expect(readByMarker("rollback", "Rollback de garantias_costo_recupero")).toContain("DROP TABLE IF EXISTS public.reclamos_proveedor;")
    expect(readByMarker("verify", "Verificación de garantias_costo_recupero")).toMatch(/ROLLBACK;\s*$/)
  })
})

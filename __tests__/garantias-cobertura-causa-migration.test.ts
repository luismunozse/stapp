// @vitest-environment node
import { describe, it, expect } from "vitest"
import { collapse, readByMarker, readBySuffix, stripComments } from "./helpers/sql-text"

// Migrations are applied by hand and CI has no Postgres: this pins by text what vitest cannot
// execute (verify/444_probes.sql covers the runtime against the real schema).

const mig = () => readBySuffix("_garantias_cobertura_causa_evidencia.sql")
const rollback = () => readByMarker("rollback", "Rollback de garantias_cobertura_causa_evidencia")
const probes = () => readByMarker("verify", "Verificación de garantias_cobertura_causa_evidencia")

const CATALOGO = "ARRAY['GOLPE', 'HUMEDAD', 'APERTURA_TERCEROS', 'MAL_USO_ELECTRICO']"

describe("garantias_cobertura_causa_evidencia (444)", () => {
  it("arranca con lock_timeout y sin transacción propia", () => {
    expect(collapse(mig())).toContain("SET LOCAL lock_timeout = '3s';")
    expect(stripComments(mig())).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
  })

  it("alcance con CHECK de los tres valores y sin NINGUNA", () => {
    const sql = collapse(mig())
    expect(sql).toContain("ALTER TABLE garantias ADD COLUMN IF NOT EXISTS alcance TEXT;")
    const check = /ADD CONSTRAINT garantias_alcance_check CHECK \(([^;]*)\)/.exec(sql)?.[1] ?? ""
    expect(check).toContain("'REPUESTO', 'MANO_OBRA', 'AMBOS'")
    expect(check).not.toContain("NINGUNA")
  })

  it("exclusiones solo del catálogo en las tres tablas", () => {
    const sql = collapse(mig())
    for (const tabla of ["garantias", "garantias_venta"]) {
      expect(sql).toContain(`ALTER TABLE ${tabla} ADD COLUMN IF NOT EXISTS exclusiones TEXT[] NOT NULL DEFAULT '{}';`)
    }
    expect(sql).toContain(
      "ALTER TABLE organizations ADD COLUMN IF NOT EXISTS garantia_exclusiones_default TEXT[] NOT NULL DEFAULT '{}';"
    )
    expect(sql.split(`<@ ${CATALOGO}`).length - 1).toBe(3)
  })

  it("causa con los cinco valores", () => {
    const sql = collapse(mig())
    expect(sql).toContain("ALTER TABLE reclamos_garantia ADD COLUMN IF NOT EXISTS causa TEXT;")
    expect(sql).toMatch(
      /ADD CONSTRAINT reclamos_garantia_causa_check CHECK \(causa IS NULL OR causa IN \('MISMA_FALLA', 'FALLA_REPUESTO', 'FALLA_NUEVA', 'MAL_USO', 'OTRA'\)\)/
    )
  })

  it("fotos de reclamo con FK en cascada, organization_id por trigger y RLS", () => {
    const sql = collapse(mig())
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.reclamos_garantia_fotos")
    expect(sql).toMatch(/reclamo_id TEXT NOT NULL REFERENCES reclamos_garantia\(id\) ON DELETE CASCADE/)
    expect(sql).toMatch(/BEFORE INSERT ON reclamos_garantia_fotos FOR EACH ROW EXECUTE FUNCTION public\.reclamos_garantia_fotos_org\(\)/)
    expect(sql).toContain("SELECT r.organization_id INTO NEW.organization_id FROM reclamos_garantia r WHERE r.id = NEW.reclamo_id;")
    expect(sql).toContain("ALTER TABLE public.reclamos_garantia_fotos ENABLE ROW LEVEL SECURITY;")
    expect(sql).toContain("REVOKE ALL ON public.reclamos_garantia_fotos FROM PUBLIC, anon, authenticated;")
  })

  it("la venta congela las exclusiones de la org al crearse", () => {
    const sql = collapse(mig())
    expect(sql).toMatch(/BEFORE INSERT ON garantias_venta FOR EACH ROW EXECUTE FUNCTION public\.garantias_venta_exclusiones_default\(\)/)
    expect(sql).toContain("garantia_exclusiones_default")
  })

  it("v_garantias se recrea con security_invoker, las columnas nuevas y los permisos", () => {
    const sql = collapse(mig())
    expect(sql).toContain("CREATE VIEW public.v_garantias WITH (security_invoker = true) AS")
    expect(sql).toMatch(/g\.alcance AS alcance/)
    expect(sql).toMatch(/g\.exclusiones AS exclusiones/)
    expect(sql).toMatch(/o\.imei AS serie/)
    expect(sql).toMatch(/string_agg\(s\.numero_serie, ' ' ORDER BY s\.numero_serie\) FROM inventario_series s WHERE s\.venta_id = v\.id AND s\.inventario_id = iv\.inventario_id/)
    expect(sql).toContain("REVOKE ALL ON public.v_garantias FROM PUBLIC, anon, authenticated;")
    expect(sql).toContain("GRANT SELECT ON public.v_garantias TO service_role;")
  })

  it("backfill del alcance desde el presupuesto", () => {
    expect(collapse(mig())).toMatch(
      /UPDATE garantias g SET alcance = o\.garantia_presupuesto_alcance FROM ordenes_servicio o WHERE o\.id = g\.orden_id AND g\.alcance IS NULL AND o\.garantia_presupuesto_alcance IN \('REPUESTO', 'MANO_OBRA', 'AMBOS'\)/
    )
  })

  it("rollback y probes existen", () => {
    expect(rollback().length).toBeGreaterThan(0)
    expect(collapse(rollback())).toContain("CREATE VIEW public.v_garantias WITH (security_invoker = true) AS")
    expect(probes().length).toBeGreaterThan(0)
  })
})

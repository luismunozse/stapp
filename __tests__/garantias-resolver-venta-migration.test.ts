// @vitest-environment node
import { describe, it, expect } from "vitest"
import { collapse, readByMarker, readBySuffix, stripComments } from "./helpers/sql-text"

// Migrations are applied by hand and CI has no Postgres: this pins by text what vitest cannot
// execute (verify/445_probes.sql covers the runtime against the real schema).

const mig = () => collapse(stripComments(readBySuffix("_reclamos_venta_resolver.sql")))
const rollback = () => collapse(readByMarker("rollback", "Rollback de reclamos_venta_resolver"))
const probes = () => readByMarker("verify", "Verificación de reclamos_venta_resolver")

/** El cuerpo de una función de la migración. */
function cuerpo(nombre: string): string {
  const sql = mig()
  const desde = sql.search(new RegExp(`CREATE OR REPLACE FUNCTION (public\\.)?${nombre}\\(`))
  expect(desde, nombre).toBeGreaterThanOrEqual(0)
  const resto = sql.slice(desde)
  const tag = /AS (\$[a-z_]*\$)/i.exec(resto)![1]
  const ini = resto.indexOf(tag) + tag.length
  return resto.slice(ini, resto.indexOf(tag, ini))
}

describe("reclamos_venta_resolver (445)", () => {
  it("sin transacción propia y con lock_timeout", () => {
    expect(readBySuffix("_reclamos_venta_resolver.sql")).toContain("SET LOCAL lock_timeout")
    expect(mig()).not.toMatch(/(^|; )(BEGIN|COMMIT);/)
  })

  it("el cambio no figura como venta ni mueve caja o cuenta corriente", () => {
    const c = cuerpo("resolver_reclamo_venta_cambio")
    expect(c).toContain("'CAMBIO_GARANTIA'")
    expect(c).toContain("'SALIDA'")
    expect(c).not.toMatch(/INSERT INTO (public\.)?(ventas|items_venta|movimientos_caja|cuenta_corriente)/)
  })

  it("el reintegro es una devolución de la venta, con una clave propia del reclamo", () => {
    const c = cuerpo("resolver_reclamo_venta_reintegro")
    expect(c).toContain("registrar_devolucion_atomica(")
    expect(c).toContain("'reclamo-garantia:'")
  })

  it("las funciones nuevas son solo de service_role", () => {
    for (const fn of ["resolver_reclamo_venta_cambio", "resolver_reclamo_venta_reintegro"]) {
      expect(mig()).toMatch(new RegExp(`REVOKE (ALL|EXECUTE) ON FUNCTION (public\\.)?${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated`))
      expect(mig()).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION (public\\.)?${fn}\\([^)]*\\) TO service_role`))
    }
  })

  it("v_garantias conserva security_invoker y sus permisos", () => {
    expect(mig()).toContain("CREATE VIEW public.v_garantias WITH (security_invoker = true) AS")
    expect(mig()).toContain("REVOKE ALL ON public.v_garantias FROM PUBLIC, anon, authenticated;")
  })

  it("rollback y probes", () => {
    expect(rollback()).toMatch(/DROP FUNCTION IF EXISTS (public\.)?resolver_reclamo_venta_cambio/)
    expect(rollback()).toMatch(/DROP COLUMN IF EXISTS tipo_resolucion/)
    expect(probes()).toMatch(/ROLLBACK;\s*$/)
  })
})

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// La 428 NO se probó contra una base (se escribió sin acceso a una). Este test
// cuida las invariantes del texto y que la vista no cambie más que en lo que
// dice el encabezado.
const dir = join(__dirname, "..", "supabase", "migrations")
const sinComentarios = (s: string) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
const leer = (...ruta: string[]) => sinComentarios(readFileSync(join(dir, ...ruta), "utf8"))
const codigo = leer("428_comisiones_costo_divisa_y_devoluciones.sql")
const rollback = leer("rollback", "428_rollback.sql")
const anterior = leer("422_comision_costo_presupuesto.sql")

const sinEspacios = (s: string) => s.replace(/\s+/g, " ").trim()

describe("migración 428: costo en divisa y devoluciones anuladas en comisiones", () => {
  it("no maneja su propia transacción (db-run la envuelve)", () => {
    expect(codigo).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
    expect(rollback).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
  })

  it("costo_repuestos_orden mantiene la firma", () => {
    expect(codigo).toMatch(/CREATE OR REPLACE FUNCTION costo_repuestos_orden\(p_orden_id TEXT\)\s+RETURNS NUMERIC/)
  })

  describe("costo de un artículo en divisa", () => {
    const fn = codigo.slice(codigo.indexOf("FUNCTION costo_repuestos_orden"), codigo.indexOf("CREATE OR REPLACE VIEW"))

    it("el costo cargado en la cotización sigue mandando", () => {
      expect(fn).toMatch(/COALESCE\(\s*i\.costo_unitario,\s*CASE/)
    })

    it("en moneda local el precio de compra vale tal cual", () => {
      expect(fn).toMatch(/WHEN inv\.moneda IS NULL THEN inv\.precio_compra/)
    })

    it("en divisa solo vale con la cotización guardada en la línea, y se multiplica", () => {
      expect(fn).toMatch(
        /WHEN i\.moneda_origen = inv\.moneda AND i\.tipo_cambio > 0\s+THEN ROUND\(inv\.precio_compra \* i\.tipo_cambio, 2\)/
      )
    })

    it("sin esa foto el costo queda NULL: el CASE no tiene ELSE ni usa cotizaciones.tipo_cambio", () => {
      const caso = fn.slice(fn.indexOf("CASE"), fn.indexOf("END"))
      expect(caso).not.toMatch(/ELSE/)
      expect(fn).not.toMatch(/c\.tipo_cambio/)
    })

    it("ya no toma precio_compra directo como respaldo", () => {
      expect(fn).not.toMatch(/COALESCE\(i\.costo_unitario, inv\.precio_compra\)/)
    })

    it("el resto de la regla de la 422 no cambió", () => {
      expect(fn).toMatch(/COALESCE\(BOOL_OR\(costo IS NOT NULL\), false\) AS trae_costos/)
      expect(fn).toMatch(/AND NOT \(r\.incluido_en_presupuesto AND t\.trae_costos\)/)
      expect(fn).toMatch(/AND c\.estado::text <> 'RECHAZADA'/)
    })
  })

  describe("devoluciones en la comisión de ventas", () => {
    it("la suma de lo devuelto filtra organización, COMPLETADA y no anulada", () => {
      expect(sinEspacios(codigo)).toContain(
        sinEspacios(`SELECT COALESCE(SUM(d.monto_devolucion), 0) AS devuelto
        FROM devoluciones_venta d
       WHERE d.venta_id = v.id AND d.organization_id = v.organization_id
         AND d.estado = 'COMPLETADA' AND NOT d.anulada
    ) dev`)
      )
    })

    it("ya no queda la suma sin filtro", () => {
      expect(sinEspacios(codigo)).not.toContain("FROM devoluciones_venta d WHERE d.venta_id = v.id ) dev")
    })
  })

  describe("la vista solo cambia en eso", () => {
    const vista = (sql: string) => sinEspacios(sql.slice(sql.indexOf("CREATE OR REPLACE VIEW v_comisiones_filas")))
    const filtroViejo = "FROM devoluciones_venta d WHERE d.venta_id = v.id ) dev"
    const filtroNuevo =
      "FROM devoluciones_venta d WHERE d.venta_id = v.id AND d.organization_id = v.organization_id AND d.estado = 'COMPLETADA' AND NOT d.anulada ) dev"

    it("deshaciendo el filtro nuevo, el texto es idéntico al de la 422", () => {
      expect(vista(anterior)).toContain(filtroViejo)
      expect(vista(codigo).replace(filtroNuevo, filtroViejo)).toBe(vista(anterior))
    })

    it("las vistas siguen cerradas a service_role", () => {
      for (const v of ["v_comisiones_filas", "v_comisiones_devengadas"]) {
        expect(codigo).toContain(`REVOKE ALL ON public.${v} FROM PUBLIC, anon, authenticated;`)
        expect(codigo).toContain(`GRANT SELECT ON public.${v} TO service_role;`)
      }
      expect(codigo).toMatch(/CREATE OR REPLACE VIEW v_comisiones_filas WITH \(security_invoker = true\)/)
    })
  })

  it("el rollback repone exactamente el texto de la 422", () => {
    const desde = (sql: string) => sinEspacios(sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION costo_repuestos_orden")))
    expect(desde(rollback)).toBe(desde(anterior))
  })
})

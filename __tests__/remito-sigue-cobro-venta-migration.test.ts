import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// El comportamiento se prueba contra la base con verify/469_probes.sql. Este
// test cuida las invariantes del texto que, si se pierden, dejan otra vez el
// remito desfasado o tocan remitos que no hay que tocar.
const sql = readFileSync(
  join(__dirname, "..", "supabase", "migrations", "469_remito_sigue_cobro_venta.sql"),
  "utf8",
)
const codigo = sql
  .split("\n")
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n")

describe("migración 469: el remito sigue lo cobrado en la venta", () => {
  it("no maneja su propia transacción (db-run la envuelve)", () => {
    expect(codigo).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
  })

  it("se dispara con cada pago de la venta y al generar el remito", () => {
    expect(codigo).toMatch(/AFTER UPDATE OF monto_abonado, estado_pago ON ventas/)
    expect(codigo).toMatch(/AFTER INSERT ON facturas[\s\S]*?WHEN \(NEW\.venta_id IS NOT NULL\)/)
  })

  it("el trigger de ventas no exige que el estado cambie: una devolución parcial puede dejarlo igual", () => {
    const trigger = codigo.match(/CREATE TRIGGER ventas_sincroniza_remito[\s\S]*?;/)?.[0]
    expect(trigger).toBeTruthy()
    expect(trigger).not.toMatch(/WHEN/)
  })

  it("cuenta lo que las devoluciones descontaron de la deuda, como el saldo de la venta", () => {
    expect(codigo).toMatch(/SUM\(d\.monto_aplicado_deuda\)/)
  })

  it("no toca remitos anulados, remitos con total 0 ni remitos de ventas anuladas", () => {
    expect(codigo).toMatch(/f\.estado_pago::text <> 'ANULADA'/)
    expect(codigo).toMatch(/f\.total > 0/)
    expect(codigo).toMatch(/v\.estado::text <> 'ANULADA'/)
  })

  it("nunca abona más que el total y solo escribe si algo cambia", () => {
    expect(codigo).toMatch(/LEAST\(\s*f\.total,/)
    expect(codigo).toMatch(/IS DISTINCT FROM n\.abonado[\s\S]*?IS DISTINCT FROM n\.estado/)
  })

  it("no mueve plata", () => {
    expect(codigo).not.toMatch(
      /(INSERT INTO|UPDATE)\s+(pagos_venta|pagos_parciales|movimientos_caja|cuenta_corriente|ventas)\b/i,
    )
  })
})

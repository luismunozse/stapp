// @vitest-environment node
import { describe, expect, it } from "vitest"
import { collapse, readBySuffix, stripComments } from "./helpers/sql-text"

// Se aplica a mano y no hay Postgres en CI: esto fija por texto lo que sostiene
// las reglas. El comportamiento se prueba con verify/470_probes.sql.
const sql = () => collapse(stripComments(readBySuffix("_mantenimientos.sql")!))

describe("migración de mantenimientos", () => {
  it("una orden por mantenimiento y fecha", () => {
    expect(sql()).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS \w+ ON public\.ordenes_servicio \(mantenimiento_id, mantenimiento_fecha\) WHERE mantenimiento_id IS NOT NULL/i)
  })

  it("borrar el mantenimiento no borra sus órdenes", () => {
    expect(sql()).toMatch(/mantenimiento_id TEXT REFERENCES public\.mantenimientos\(id\) ON DELETE SET NULL/i)
  })

  it("solo entra service_role", () => {
    expect(sql()).toContain("ALTER TABLE public.mantenimientos ENABLE ROW LEVEL SECURITY")
    expect(sql()).toContain("REVOKE ALL ON public.mantenimientos FROM PUBLIC, anon, authenticated")
  })

  it("acota día y frecuencia", () => {
    expect(sql()).toMatch(/dia_del_mes BETWEEN 1 AND 31/i)
    expect(sql()).toMatch(/cada_meses IN \(1, 2, 3, 6, 12\)/i)
  })
})

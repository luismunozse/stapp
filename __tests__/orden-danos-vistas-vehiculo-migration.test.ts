// @vitest-environment node
import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import { join } from "path"
import { VISTAS_DANO } from "@/components/ordenes/danos/diagramas"

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/453_orden_danos_vistas_vehiculo.sql"), "utf8")

describe("migración 453: vistas de vehículo", () => {
  it("el CHECK acepta exactamente las vistas del catálogo", () => {
    expect(SQL).toContain(`CHECK (vista IN (${VISTAS_DANO.map((v) => `'${v}'`).join(", ")}))`)
  })
})

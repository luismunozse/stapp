// @vitest-environment node
import { describe, expect, it } from "vitest"
import { collapse, readBySuffix, stripComments } from "./helpers/sql-text"
import { LIFECYCLE_TEMPLATE_TYPES } from "@/lib/emails/sample-data"

// Sin su fila en email_templates, resolveTemplate bloquea el correo.
const TIPOS = ["PAGO_UNICO_VENCE_5", "PAGO_UNICO_VENCE_1"]

describe("migración de los correos de pago único", () => {
  it.each(TIPOS)("%s queda publicado, sin cuerpo propio y sin pisar una edición", (tipo) => {
    const sql = collapse(stripComments(readBySuffix("_correos_pago_unico.sql")!))
    expect(sql).toMatch(new RegExp(`\\('${tipo}', 'retention', '[^']+', '[^']+', '', '', '\\[[^\\]]+\\]'::jsonb, 'PUBLISHED'`))
    expect(sql).toMatch(/ON CONFLICT \(type\) DO NOTHING/i)
  })

  it.each(TIPOS)("%s se puede ver y probar desde el superadmin", (tipo) => {
    expect(LIFECYCLE_TEMPLATE_TYPES.has(tipo)).toBe(true)
  })
})

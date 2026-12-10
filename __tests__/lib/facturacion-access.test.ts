import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock("@/lib/facturacion/arca/stapp-cert", () => ({
  getCertificadoStapp: vi.fn(),
  ArcaStappCertError: class ArcaStappCertError extends Error {},
}))

import { hasPlanFeature } from "@/lib/subscriptions"
import { supabaseAdmin } from "@/lib/supabase"
import { getCertificadoStapp, ArcaStappCertError } from "@/lib/facturacion/arca/stapp-cert"
import { canEmitirFacturaElectronica } from "@/lib/facturacion/access"

function orgRow(row: any) {
  return { select: () => ({ eq: () => ({ single: async () => ({ data: row }) }) }) }
}
function credRow(row: any) {
  return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }
}
function credRowError(error: any) {
  return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error }) }) }) }
}

describe("canEmitirFacturaElectronica", () => {
  beforeEach(() => vi.clearAllMocks())
  it("false when plan lacks the feature", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(false)
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })
  // El proveedor externo anterior a ARCA ya no se ofrece: una fila vieja suya
  // (o sin `provider`) no habilita la emisión.
  it.each(["tusfacturas", null])("false when the row belongs to a retired provider (%s)", async (provider) => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(credRow({ organization_id: "o1", provider }))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })
  it("false when pais != AR", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(supabaseAdmin.from as any).mockReturnValueOnce(orgRow({ pais: "MX", facturacion_electronica_habilitada: true }))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })
  it("false when facturacion_electronica_habilitada is toggled off", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(supabaseAdmin.from as any).mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: false }))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })
  it("false when no credentials row exists", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(credRow(null))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })
  it("fails closed to false when hasPlanFeature throws", async () => {
    ;(hasPlanFeature as any).mockRejectedValue(new Error("boom"))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })

  // Fase 4: ArcaDirectProvider ya emite, asi que una fila `arca` completa
  // habilita la emision. El gate que queda es el del certificado: `estado`
  // puede haber quedado 'conectado' del ultimo guardado mientras el
  // certificado vencia, asi que la vigencia se deriva en lectura y no se
  // confia en la columna.
  it("true when provider='arca' and the certificate has not expired", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(
        credRow({ organization_id: "o1", provider: "arca", cert_not_after: "2099-01-01T00:00:00Z" })
      )
    expect(await canEmitirFacturaElectronica("o1")).toBe(true)
  })

  it("false when provider='arca' and the certificate already expired", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(
        credRow({ organization_id: "o1", provider: "arca", cert_not_after: "2020-01-01T00:00:00Z" })
      )
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })

  // Fail-closed: sin fecha de vencimiento no se puede afirmar que el
  // certificado sirva. La fila deberia venir siempre con cert_not_after (lo
  // escribe el PUT de credenciales), asi que un NULL aca es una fila rara.
  it("false when provider='arca' and cert_not_after is missing", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(credRow({ organization_id: "o1", provider: "arca", cert_not_after: null }))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })

  // Migración 299 sin aplicar: en ese esquema ARCA no existe como proveedor y
  // el externo anterior ya no se ofrece, así que no hay con qué emitir.
  it.each([
    { code: "42703", message: "column facturacion_credenciales.provider does not exist" },
    { code: "PGRST204", message: "schema cache" },
  ])("fails closed when migration 299 hasn't landed ($code)", async (error) => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(credRowError(error))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
    expect(supabaseAdmin.from).toHaveBeenCalledTimes(2)
  })

  /**
   * Delegacion: la fila del taller NO tiene certificado, asi que el gate de
   * vencimiento mira el de la PLATAFORMA. Si mirara cert_not_after de la fila
   * (siempre NULL aca) ninguna org delegada podria facturar nunca.
   */
  it("true when provider='arca_delegado' and the platform certificate is valid", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(getCertificadoStapp as any).mockReturnValue({ notAfter: "2099-01-01T00:00:00Z" })
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(credRow({ organization_id: "o1", provider: "arca_delegado", estado: "conectado", cert_not_after: null }))
    expect(await canEmitirFacturaElectronica("o1")).toBe(true)
  })

  it("false when provider='arca_delegado' and the platform certificate expired", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(getCertificadoStapp as any).mockReturnValue({ notAfter: "2020-01-01T00:00:00Z" })
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(credRow({ organization_id: "o1", provider: "arca_delegado", estado: "conectado" }))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })

  it("false when provider='arca_delegado' and the platform certificate is not configured", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(getCertificadoStapp as any).mockImplementation(() => {
      throw new ArcaStappCertError("ARCA_STAPP_CERT_B64 no configurada")
    })
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(credRow({ organization_id: "o1", provider: "arca_delegado", estado: "conectado" }))
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })

  it("false when provider='arca_delegado' and the delegation is pending verification", async () => {
    ;(hasPlanFeature as any).mockResolvedValue(true)
    ;(getCertificadoStapp as any).mockReturnValue({ notAfter: "2099-01-01T00:00:00Z" })
    ;(supabaseAdmin.from as any)
      .mockReturnValueOnce(orgRow({ pais: "AR", facturacion_electronica_habilitada: true }))
      .mockReturnValueOnce(
        credRow({ organization_id: "o1", provider: "arca_delegado", estado: "pendiente_verificacion" })
      )
    expect(await canEmitirFacturaElectronica("o1")).toBe(false)
  })
})

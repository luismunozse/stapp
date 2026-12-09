// @vitest-environment node
/**
 * Tests: /api/facturacion-electronica/credenciales
 *
 * ADMIN-only endpoint, reescrito para el proveedor ARCA directo
 * (sdd/facturacion-arca-directa, design ADR-01/ADR-04/ADR-14, tasks 1.6).
 * GET expone metadata derivada del certificado (nunca el PEM). PUT es
 * write-only: valida el par cert/clave, cifra y persiste — nunca ecoa el
 * secreto de vuelta, ni siquiera en el 200 de éxito.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  mockAuthSuccess,
  mockAuthError,
  createChainMock,
  mockSupabaseFrom,
  createPostRequest,
  parseResponse,
} from "./helpers"

vi.mock("@/lib/facturacion/crypto", () => ({
  encryptSecret: vi.fn((s: string) => `enc(${s})`),
  decryptSecret: vi.fn((s: string) => s),
}))

vi.mock("@/lib/facturacion/arca/cert", async () => {
  const actual = await vi.importActual<typeof import("@/lib/facturacion/arca/cert")>(
    "@/lib/facturacion/arca/cert"
  )
  return { ...actual, validateCertKeyPair: vi.fn() }
})

import { encryptSecret } from "@/lib/facturacion/crypto"
vi.mock("@/lib/email", () => ({
  sendDelegacionArcaPendienteNotification: vi.fn(),
}))

import { sendDelegacionArcaPendienteNotification } from "@/lib/email"
vi.mock("@/lib/facturacion/arca/stapp-cert", () => ({
  getCertificadoStapp: vi.fn(),
  ArcaStappCertError: class ArcaStappCertError extends Error {},
}))

import { validateCertKeyPair, CertValidationError } from "@/lib/facturacion/arca/cert"
import { getCertificadoStapp, ArcaStappCertError } from "@/lib/facturacion/arca/stapp-cert"
import { GET, PUT } from "@/app/api/facturacion-electronica/credenciales/route"

const VALID_RESULT = {
  cuit: "20123456789",
  subject: "C=AR\nO=Test Org\nCN=Test\nserialNumber=CUIT 20123456789",
  fingerprint: "AA:BB:CC",
  notBefore: "2026-01-01T00:00:00.000Z",
  notAfter: "2030-01-01T00:00:00.000Z",
}

describe("facturacion-electronica/credenciales", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(validateCertKeyPair as any).mockReturnValue(VALID_RESULT)
    ;(encryptSecret as any).mockImplementation((s: string) => `enc(${s})`)
  })

  describe("GET", () => {
    it("401 unauthenticated", async () => {
      mockAuthError()
      const { status } = await parseResponse(await GET())
      expect(status).toBe(401)
    })

    it("sin_configurar / conectado=false when no row exists", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      mockSupabaseFrom({ facturacion_credenciales: createChainMock(null) })

      const { status, body } = await parseResponse(await GET())

      expect(status).toBe(200)
      expect(body.conectado).toBe(false)
      expect(body.estado).toBe("sin_configurar")
      expect(body.cuit).toBeNull()
    })

    it("returns derived cert metadata, never the PEM material", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      mockSupabaseFrom({
        facturacion_credenciales: createChainMock({
          organization_id: "o1",
          provider: "arca",
          cuit: "20123456789",
          cert_subject: VALID_RESULT.subject,
          cert_not_before: "2026-01-01T00:00:00.000Z",
          cert_not_after: "2030-01-01T00:00:00.000Z",
          cert_fingerprint: "AA:BB:CC",
          estado: "conectado",
          punto_venta: 1,
          condicion_fiscal: "MONOTRIBUTO",
          updated_at: "2026-08-19",
          cert_pem_enc: "enc(should-never-appear)",
          key_pem_enc: "enc(should-never-appear-either)",
        }),
      })

      const { status, body } = await parseResponse(await GET())

      expect(status).toBe(200)
      expect(body.conectado).toBe(true)
      expect(body.provider).toBe("arca")
      expect(body.estado).toBe("conectado")
      expect(body.cuit).toBe("20123456789")
      expect(body.certSubject).toBe(VALID_RESULT.subject)
      expect(body.certNotAfter).toBe("2030-01-01T00:00:00.000Z")
      expect(JSON.stringify(body)).not.toContain("should-never-appear")
      expect(body.cert_pem_enc).toBeUndefined()
      expect(body.key_pem_enc).toBeUndefined()
      expect(body.certPemEnc).toBeUndefined()
      expect(body.keyPemEnc).toBeUndefined()
    })

    it("computes estado=cert_vencido when cert_not_after has passed, overriding the stored estado", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      mockSupabaseFrom({
        facturacion_credenciales: createChainMock({
          organization_id: "o1",
          provider: "arca",
          cuit: "20123456789",
          cert_not_after: "2020-01-01T00:00:00.000Z",
          estado: "conectado",
        }),
      })

      const { body } = await parseResponse(await GET())
      expect(body.estado).toBe("cert_vencido")
    })

    it("degrades tier-A (migration 299 missing) to sin_configurar with migracionPendiente flag", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      mockSupabaseFrom({
        facturacion_credenciales: createChainMock(null, {
          code: "42703",
          message: "column facturacion_credenciales.provider does not exist",
        }),
      })

      const { status, body } = await parseResponse(await GET())
      expect(status).toBe(200)
      expect(body.estado).toBe("sin_configurar")
      expect(body.conectado).toBe(false)
      expect(body.migracionPendiente).toBe(true)
    })
  })

  describe("PUT", () => {
    function putBody(overrides: any = {}) {
      return createPostRequest({
        certPem: "-----BEGIN CERTIFICATE-----\nfake\n-----END CERTIFICATE-----",
        keyPem: "-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----",
        cuit: "20123456789",
        condicionFiscal: "MONOTRIBUTO",
        ...overrides,
      })
    }

    it("403 for non-ADMIN", async () => {
      mockAuthSuccess({ role: "VENDEDOR" })
      const { status } = await parseResponse(await PUT(putBody()))
      expect(status).toBe(403)
    })

    // Dual-accept routing (review PR2, engram #1125, P1b): the credentials
    // table has a real, reachable TusFacturas row in production
    // (facturacion_electronica has been live for plan Profesional since
    // migration 296) — the old apitoken/apikey/usertoken shape must keep
    // working exactly as before, side by side with the new certPem/keyPem
    // shape.
    describe("shape routing", () => {
      it("400 ambiguous when the payload mixes certPem with apitoken", async () => {
        mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
        const { status, body } = await parseResponse(
          await PUT(createPostRequest({ certPem: "x", keyPem: "y", cuit: "20123456789", apitoken: "a" }))
        )
        expect(status).toBe(400)
        expect(body.error).toBeDefined()
        expect(validateCertKeyPair).not.toHaveBeenCalled()
      })

      it("400 on an invalid JSON body", async () => {
        mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
        const { status } = await parseResponse(
          await PUT(new Request("http://localhost/x", { method: "PUT", body: "not json" }))
        )
        expect(status).toBe(400)
      })
    })

    it("400 when certPem, keyPem or cuit is missing", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const { status, body } = await parseResponse(await PUT(putBody({ keyPem: undefined })))
      expect(status).toBe(400)
      expect(body.error).toBeDefined()
      expect(validateCertKeyPair).not.toHaveBeenCalled()
    })

    it("400 when cuit is not an 11-digit number", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const { status, body } = await parseResponse(await PUT(putBody({ cuit: "abc" })))
      expect(status).toBe(400)
      expect(body.error).toMatch(/cuit/i)
      expect(validateCertKeyPair).not.toHaveBeenCalled()
    })

    it("400 with the validator's code when the cert/key pair does not match", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      ;(validateCertKeyPair as any).mockImplementation(() => {
        throw new CertValidationError("MODULUS_MISMATCH", "no matchean")
      })

      const { status, body } = await parseResponse(await PUT(putBody()))
      expect(status).toBe(400)
      expect(body.code).toBe("MODULUS_MISMATCH")
    })

    it("400 with the validator's code when the CUIT does not match the cert", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      ;(validateCertKeyPair as any).mockImplementation(() => {
        throw new CertValidationError("CUIT_MISMATCH", "cuit distinto")
      })

      const { status, body } = await parseResponse(await PUT(putBody()))
      expect(status).toBe(400)
      expect(body.code).toBe("CUIT_MISMATCH")
    })

    it("409 CUIT_EN_USO si el CUIT ya está conectado en otro taller, sin guardar nada", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })
      const chain = Object.assign(createChainMock([{ organization_id: "o2" }]), { upsert: upsertSpy })
      mockSupabaseFrom({ facturacion_credenciales: chain as any })

      const { status, body } = await parseResponse(await PUT(putBody()))

      expect(status).toBe(409)
      expect(body.code).toBe("CUIT_EN_USO")
      expect(chain.neq).toHaveBeenCalledWith("organization_id", "o1")
      expect(upsertSpy).not.toHaveBeenCalled()
    })

    it("encrypts, upserts as provider=arca, and never echoes the PEM material back", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })
      mockSupabaseFrom({ facturacion_credenciales: Object.assign(createChainMock([]), { upsert: upsertSpy }) as any })

      const { status, body } = await parseResponse(await PUT(putBody()))

      expect(status).toBe(200)
      expect(upsertSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          organization_id: "o1",
          provider: "arca",
          cert_pem_enc: expect.stringContaining("enc("),
          key_pem_enc: expect.stringContaining("enc("),
          cuit: VALID_RESULT.cuit,
          cert_subject: VALID_RESULT.subject,
          cert_fingerprint: VALID_RESULT.fingerprint,
          cert_not_before: VALID_RESULT.notBefore,
          cert_not_after: VALID_RESULT.notAfter,
          condicion_fiscal: "MONOTRIBUTO",
          estado: "conectado",
        })
      )
      expect(JSON.stringify(body)).not.toContain("fake")
      expect(body.cert_pem_enc).toBeUndefined()
      expect(body.certPem).toBeUndefined()
      expect(body.keyPem).toBeUndefined()
    })

    /**
     * El punto de venta lo da de alta el contribuyente en ARCA y no tiene por
     * que ser el 1: emitir contra un punto de venta que no existe rebota.
     * Antes de esto putArca ni siquiera lo persistia y toda fila nueva
     * quedaba con el default 1 del schema.
     */
    it("persists the punto de venta sent with the certificate", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })
      mockSupabaseFrom({ facturacion_credenciales: Object.assign(createChainMock([]), { upsert: upsertSpy }) as any })

      const { status, body } = await parseResponse(await PUT(putBody({ puntoVenta: 3 })))

      expect(status).toBe(200)
      expect(upsertSpy).toHaveBeenCalledWith(expect.objectContaining({ punto_venta: 3 }))
      expect(body.puntoVenta).toBe(3)
    })

    it("defaults the punto de venta to 1 when it is not sent", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })
      mockSupabaseFrom({ facturacion_credenciales: Object.assign(createChainMock([]), { upsert: upsertSpy }) as any })

      await PUT(putBody())

      expect(upsertSpy).toHaveBeenCalledWith(expect.objectContaining({ punto_venta: 1 }))
    })

    it("400 when the punto de venta is not a positive integer", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const { status } = await parseResponse(await PUT(putBody({ puntoVenta: 0 })))
      expect(status).toBe(400)
    })

    // ARCA numera los puntos de venta con 5 digitos: 99999 es el techo real.
    it("400 when the punto de venta exceeds the 5-digit ARCA range", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const { status } = await parseResponse(await PUT(putBody({ puntoVenta: 100000 })))
      expect(status).toBe(400)
    })

    it("500 'cifrado no configurado' when FACTURACION_ENCRYPTION_KEY is unset (encryptSecret throws)", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      ;(encryptSecret as any).mockImplementation(() => {
        throw new Error("FACTURACION_ENCRYPTION_KEY no configurada")
      })

      const { status, body } = await parseResponse(await PUT(putBody()))
      expect(status).toBe(500)
      expect(body.error).toMatch(/cifrado/i)
    })

    it("503 tier-A degradation when the upsert fails because migration 299 hasn't landed", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = vi.fn().mockResolvedValue({
        data: null,
        error: { code: "PGRST204", message: "Could not find the 'cert_pem_enc' column" },
      })
      mockSupabaseFrom({ facturacion_credenciales: Object.assign(createChainMock([]), { upsert: upsertSpy }) as any })

      const { status, body } = await parseResponse(await PUT(putBody()))
      expect(status).toBe(503)
      expect(body.error).toBeDefined()
    })

    // P3s (review PR2, engram #1125): reject oversized PEM input before
    // doing any crypto work on it. 64KB is generous — a real X.509 cert/key
    // PEM is a few KB at most.
    it("400 when certPem exceeds the 64KB size guard", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const huge = "x".repeat(64 * 1024 + 1)
      const { status, body } = await parseResponse(await PUT(putBody({ certPem: huge })))
      expect(status).toBe(400)
      expect(body.error).toMatch(/tama|size|64/i)
      expect(validateCertKeyPair).not.toHaveBeenCalled()
    })

    it("400 when keyPem exceeds the 64KB size guard", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const huge = "x".repeat(64 * 1024 + 1)
      const { status, body } = await parseResponse(await PUT(putBody({ keyPem: huge })))
      expect(status).toBe(400)
      expect(body.error).toMatch(/tama|size|64/i)
      expect(validateCertKeyPair).not.toHaveBeenCalled()
    })
  })

  // Restored TusFacturas-shape coverage (review PR2, engram #1125, P1b):
  // this is the pre-PR2 contract, now routed through the dual-accept PUT.
  // Response shape must match exactly what components/configuracion/
  // configuracion-form.tsx (live, unmodified) reads: conectado, puntoVenta,
  // condicionFiscal.
  describe("PUT — tusfacturas shape (legacy, dual-accept)", () => {
    function legacyBody(overrides: any = {}) {
      return createPostRequest({
        apitoken: "a",
        apikey: "k",
        usertoken: "u",
        puntoVenta: 1,
        condicionFiscal: "MONOTRIBUTO",
        ...overrides,
      })
    }

    it("403 for non-ADMIN", async () => {
      mockAuthSuccess({ role: "VENDEDOR" })
      const { status } = await parseResponse(await PUT(legacyBody()))
      expect(status).toBe(403)
    })

    it("400 when a required secret is missing", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const { status, body } = await parseResponse(await PUT(legacyBody({ usertoken: undefined })))
      expect(status).toBe(400)
      expect(body.error).toBeDefined()
    })

    it("400 when puntoVenta is not a positive integer", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })
      mockSupabaseFrom({ facturacion_credenciales: Object.assign(createChainMock([]), { upsert: upsertSpy }) as any })

      const { status, body } = await parseResponse(await PUT(legacyBody({ puntoVenta: -5 })))

      expect(status).toBe(400)
      expect(body.error).toBe("Punto de venta inválido")
      expect(upsertSpy).not.toHaveBeenCalled()
    })

    it("encrypts secrets, tags provider=tusfacturas, and the response never includes them (exact pre-PR2 contract)", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })
      mockSupabaseFrom({ facturacion_credenciales: Object.assign(createChainMock([]), { upsert: upsertSpy }) as any })

      const { status, body } = await parseResponse(
        await PUT(legacyBody({ puntoVenta: 3, condicionFiscal: "RESPONSABLE_INSCRIPTO" }))
      )

      expect(status).toBe(200)
      expect(upsertSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          organization_id: "o1",
          provider: "tusfacturas",
          apitoken_enc: "enc(a)",
          apikey_enc: "enc(k)",
          usertoken_enc: "enc(u)",
          punto_venta: 3,
          condicion_fiscal: "RESPONSABLE_INSCRIPTO",
        })
      )
      // Contrato de respuesta EXACTO al de antes de PR2 — sin `provider`, sin
      // metadata de certificado: components/configuracion/configuracion-form.tsx
      // solo lee conectado/puntoVenta/condicionFiscal.
      expect(body).toEqual({ conectado: true, puntoVenta: 3, condicionFiscal: "RESPONSABLE_INSCRIPTO" })
      expect(JSON.stringify(body)).not.toContain("enc(")
    })

    it("500 'cifrado no configurado' when FACTURACION_ENCRYPTION_KEY is unset", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      ;(encryptSecret as any).mockImplementation(() => {
        throw new Error("FACTURACION_ENCRYPTION_KEY no configurada")
      })

      const { status, body } = await parseResponse(await PUT(legacyBody()))
      expect(status).toBe(500)
      expect(body.error).toMatch(/cifrado/i)
    })

    it("degrades tier-A: retries the upsert without `provider` when migration 299 hasn't landed, and still succeeds", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = vi
        .fn()
        .mockResolvedValueOnce({
          data: null,
          error: { code: "PGRST204", message: "Could not find the 'provider' column" },
        })
        .mockResolvedValueOnce({ data: null, error: null })
      mockSupabaseFrom({ facturacion_credenciales: Object.assign(createChainMock([]), { upsert: upsertSpy }) as any })

      const { status, body } = await parseResponse(await PUT(legacyBody({ puntoVenta: 3 })))

      expect(status).toBe(200)
      expect(body).toEqual({ conectado: true, puntoVenta: 3, condicionFiscal: "MONOTRIBUTO" })
      expect(upsertSpy).toHaveBeenCalledTimes(2)
      expect(upsertSpy.mock.calls[0][0]).toHaveProperty("provider", "tusfacturas")
      expect(upsertSpy.mock.calls[1][0]).not.toHaveProperty("provider")
    })
  })

  /**
   * Modelo de DELEGACION: la fila del taller no guarda certificado. Aporta su
   * CUIT (el que viaja en Auth.Cuit) y su punto de venta; el certificado es el
   * de la plataforma y vive en variables de entorno.
   */
  describe("PUT — forma delegada", () => {
    function putDelegado(overrides: any = {}) {
      return createPostRequest({
        modo: "delegado",
        cuit: "30-71095505-7",
        puntoVenta: 3,
        condicionFiscal: "RESPONSABLE_INSCRIPTO",
        ...overrides,
      })
    }

    /** La tabla responde el select previo (`previa`) y registra el upsert. */
    function mockTablas(previa: any, upsertSpy = vi.fn().mockResolvedValue({ data: null, error: null })) {
      const credenciales: any = createChainMock(previa)
      credenciales.upsert = upsertSpy
      mockSupabaseFrom({
        facturacion_credenciales: credenciales,
        organizations: createChainMock({ nombre: "Taller Uno SRL", nombre_mostrar: "Taller Uno" }),
      })
      return upsertSpy
    }

    it("guarda provider=arca_delegado con el CUIT del taller y SIN certificado", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const upsertSpy = mockTablas(null)

      const { status, body } = await parseResponse(await PUT(putDelegado()))

      expect(status).toBe(200)
      expect(upsertSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          organization_id: "o1",
          provider: "arca_delegado",
          cuit: "30710955057",
          punto_venta: 3,
          condicion_fiscal: "RESPONSABLE_INSCRIPTO",
          cert_pem_enc: null,
          key_pem_enc: null,
        })
      )
      expect(body.provider).toBe("arca_delegado")
      expect(body.cuit).toBe("30710955057")
    })

    /**
     * Cualquier org puede declarar cualquier CUIT: la fila nace pendiente y solo
     * la plataforma (superadmin) la pasa a 'conectado' tras verificar el CUIT.
     */
    describe("verificación del CUIT", () => {
      beforeEach(() => {
        mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
        vi.mocked(sendDelegacionArcaPendienteNotification).mockResolvedValue(undefined as any)
      })

      it("una delegación nueva queda pendiente_verificacion", async () => {
        const upsertSpy = mockTablas(null)

        const { status, body } = await parseResponse(await PUT(putDelegado()))

        expect(status).toBe(200)
        expect(upsertSpy).toHaveBeenCalledWith(expect.objectContaining({ estado: "pendiente_verificacion" }))
        expect(body.estado).toBe("pendiente_verificacion")
      })

      it("cambiar el CUIT de una delegación verificada la vuelve a dejar pendiente", async () => {
        const upsertSpy = mockTablas({ provider: "arca_delegado", cuit: "20111111112", estado: "conectado" })

        await PUT(putDelegado())

        expect(upsertSpy).toHaveBeenCalledWith(expect.objectContaining({ estado: "pendiente_verificacion" }))
      })

      it("venir de otro proveedor deja la delegación pendiente aunque fuera el mismo CUIT", async () => {
        const upsertSpy = mockTablas({ provider: "arca", cuit: "30710955057", estado: "conectado" })

        await PUT(putDelegado())

        expect(upsertSpy).toHaveBeenCalledWith(expect.objectContaining({ estado: "pendiente_verificacion" }))
      })

      it("guardar el mismo CUIT ya verificado conserva 'conectado'", async () => {
        const upsertSpy = mockTablas({ provider: "arca_delegado", cuit: "30710955057", estado: "conectado" })

        const { body } = await parseResponse(await PUT(putDelegado({ puntoVenta: 5 })))

        expect(upsertSpy).toHaveBeenCalledWith(expect.objectContaining({ estado: "conectado", punto_venta: 5 }))
        expect(body.estado).toBe("conectado")
      })

      it("guardar el mismo CUIT todavía pendiente no lo verifica", async () => {
        const upsertSpy = mockTablas({
          provider: "arca_delegado",
          cuit: "30710955057",
          estado: "pendiente_verificacion",
        })

        await PUT(putDelegado({ puntoVenta: 5 }))

        expect(upsertSpy).toHaveBeenCalledWith(expect.objectContaining({ estado: "pendiente_verificacion" }))
      })

      it("409 si el CUIT ya está vinculado a otra organización (índice único)", async () => {
        mockTablas(null, vi.fn().mockResolvedValue({ data: null, error: { code: "23505", message: "duplicate" } }))

        const { status, body } = await parseResponse(await PUT(putDelegado()))

        expect(status).toBe(409)
        expect(body.error).toMatch(/otra cuenta/i)
        expect(sendDelegacionArcaPendienteNotification).not.toHaveBeenCalled()
      })
    })

    describe("aviso a la plataforma", () => {
      const PREVIA_IGUAL = { provider: "arca_delegado", cuit: "30710955057" }

      beforeEach(() => {
        mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
        vi.mocked(sendDelegacionArcaPendienteNotification).mockResolvedValue(undefined as any)
      })

      it("avisa cuando la organización no tenía credenciales", async () => {
        mockTablas(null)

        const { status } = await parseResponse(await PUT(putDelegado()))

        expect(status).toBe(200)
        expect(sendDelegacionArcaPendienteNotification).toHaveBeenCalledTimes(1)
        expect(sendDelegacionArcaPendienteNotification).toHaveBeenCalledWith({
          organizationId: "o1",
          organizationName: "Taller Uno",
          cuit: "30710955057",
          puntoVenta: 3,
          condicionFiscal: "RESPONSABLE_INSCRIPTO",
        })
      })

      it("avisa cuando venía de otro proveedor", async () => {
        mockTablas({ provider: "arca", cuit: "30710955057" })
        await PUT(putDelegado())
        expect(sendDelegacionArcaPendienteNotification).toHaveBeenCalledTimes(1)
      })

      it("avisa cuando cambia el CUIT", async () => {
        mockTablas({ provider: "arca_delegado", cuit: "20111111112" })
        await PUT(putDelegado())
        expect(sendDelegacionArcaPendienteNotification).toHaveBeenCalledTimes(1)
      })

      it("NO avisa al guardar de nuevo los mismos datos", async () => {
        mockTablas(PREVIA_IGUAL)
        const { status } = await parseResponse(await PUT(putDelegado({ puntoVenta: 5 })))
        expect(status).toBe(200)
        expect(sendDelegacionArcaPendienteNotification).not.toHaveBeenCalled()
      })

      it("NO avisa si el upsert falla", async () => {
        mockTablas(null, vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } }))
        const { status } = await parseResponse(await PUT(putDelegado()))
        expect(status).toBe(500)
        expect(sendDelegacionArcaPendienteNotification).not.toHaveBeenCalled()
      })

      it("responde 200 aunque el mail falle", async () => {
        mockTablas(null)
        vi.mocked(sendDelegacionArcaPendienteNotification).mockRejectedValue(new Error("resend caído"))
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

        const { status, body } = await parseResponse(await PUT(putDelegado()))

        expect(status).toBe(200)
        expect(body.provider).toBe("arca_delegado")
        expect(errorSpy).toHaveBeenCalled()
        errorSpy.mockRestore()
      })
    })

    it("400 cuando falta el CUIT del taller", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const { status } = await parseResponse(await PUT(putDelegado({ cuit: undefined })))
      expect(status).toBe(400)
    })

    it("400 cuando el CUIT no tiene 11 dígitos", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const { status } = await parseResponse(await PUT(putDelegado({ cuit: "123" })))
      expect(status).toBe(400)
    })

    it("400 ambiguo si mezcla la forma delegada con un certificado", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      const { status } = await parseResponse(await PUT(putDelegado({ certPem: "x", keyPem: "y" })))
      expect(status).toBe(400)
    })
  })

  /**
   * El taller necesita ver A QUE CUIT delegar antes de poder hacer el tramite.
   * Sale del certificado de plataforma para no duplicar la fuente de verdad.
   */
  describe("GET — CUIT de la plataforma", () => {
    it("expone el CUIT al que hay que delegar el servicio", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      ;(getCertificadoStapp as any).mockReturnValue({
        cuit: "23944498389",
        certPem: "C",
        keyPem: "K",
        notAfter: "2028-09-12T22:16:31.000Z",
        subject: "CN=stapp-prod",
      })
      mockSupabaseFrom({ facturacion_credenciales: createChainMock(null) })

      const { status, body } = await parseResponse(await GET())

      expect(status).toBe(200)
      expect(body.cuitPlataforma).toBe("23944498389")
    })

    it("devuelve cuitPlataforma null si el certificado de plataforma no está configurado", async () => {
      mockAuthSuccess({ role: "ADMIN", organizationId: "o1" })
      ;(getCertificadoStapp as any).mockImplementation(() => {
        throw new ArcaStappCertError("ARCA_STAPP_CERT_B64 no configurada")
      })
      mockSupabaseFrom({ facturacion_credenciales: createChainMock(null) })

      const { status, body } = await parseResponse(await GET())

      expect(status).toBe(200)
      expect(body.cuitPlataforma).toBeNull()
    })
  })
})

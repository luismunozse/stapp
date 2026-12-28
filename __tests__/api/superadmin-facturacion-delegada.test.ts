import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextResponse } from "next/server"
import { createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/superadmin-auth", () => ({
  requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "admin@stapp.com.ar" }),
}))
vi.mock("@/lib/superadmin-audit", () => ({
  createSuperadminAuditLogger: vi.fn(() => ({ log: vi.fn().mockResolvedValue(undefined) })),
}))
vi.mock("@/lib/facturacion/avisar-delegacion-aprobada", () => ({
  avisarDelegacionAprobada: vi.fn(),
}))

import { requireSuperadmin } from "@/lib/superadmin-auth"
import { avisarDelegacionAprobada } from "@/lib/facturacion/avisar-delegacion-aprobada"
import { GET, POST } from "@/app/api/superadmin/organizations/[id]/facturacion-delegada/route"

const params = { params: Promise.resolve({ id: "org-1" }) }
const post = (body: unknown) =>
  new Request("http://localhost/api/superadmin/organizations/org-1/facturacion-delegada", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

const FILA = {
  provider: "arca_delegado",
  cuit: "30710955057",
  estado: "pendiente_verificacion",
  punto_venta: 2,
  condicion_fiscal: "MONOTRIBUTO",
  updated_at: "2026-11-10T12:00:00Z",
}

/** select previo devuelve `fila`; el update devuelve `actualizada`. */
function mockCredenciales(fila: any, actualizada: any = { ...fila }) {
  const updateChain = createChainMock(actualizada, null)
  const cred: any = createChainMock(fila, null)
  cred.update = vi.fn().mockReturnValue(updateChain)
  mockSupabaseFrom({ facturacion_credenciales: cred })
  return { cred, updateChain }
}

describe("superadmin — verificación de la delegación ARCA", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireSuperadmin).mockResolvedValue({ error: null, email: "admin@stapp.com.ar" } as any)
    vi.mocked(avisarDelegacionAprobada).mockResolvedValue(true)
  })

  it("GET devuelve la delegación de la organización", async () => {
    mockCredenciales(FILA)

    const { status, body } = await parseResponse(await GET(new Request("http://x"), params))

    expect(status).toBe(200)
    expect(body.delegacion).toMatchObject({ cuit: "30710955057", estado: "pendiente_verificacion", puntoVenta: 2 })
  })

  it("GET devuelve null si la organización no factura por delegación", async () => {
    mockCredenciales({ ...FILA, provider: "arca" })

    const { body } = await parseResponse(await GET(new Request("http://x"), params))

    expect(body.delegacion).toBeNull()
  })

  it("aprobar pasa una delegación pendiente a 'conectado'", async () => {
    const { cred, updateChain } = mockCredenciales(FILA, { ...FILA, estado: "conectado" })

    const { status, body } = await parseResponse(await POST(post({ accion: "aprobar" }), params))

    expect(status).toBe(200)
    expect(cred.update).toHaveBeenCalledWith(expect.objectContaining({ estado: "conectado" }))
    expect(updateChain.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(updateChain.eq).toHaveBeenCalledWith("provider", "arca_delegado")
    expect(updateChain.eq).toHaveBeenCalledWith("cuit", "30710955057")
    expect(body.delegacion.estado).toBe("conectado")
  })

  it("rechazar deja la delegación en 'error'", async () => {
    const { cred } = mockCredenciales({ ...FILA, estado: "conectado" }, { ...FILA, estado: "error" })

    const { status } = await parseResponse(await POST(post({ accion: "rechazar" }), params))

    expect(status).toBe(200)
    expect(cred.update).toHaveBeenCalledWith(expect.objectContaining({ estado: "error" }))
  })

  it("409 si la delegación cambió de CUIT mientras se revisaba (el update no matchea)", async () => {
    mockCredenciales(FILA, null)

    const { status } = await parseResponse(await POST(post({ accion: "aprobar" }), params))

    expect(status).toBe(409)
  })

  it("404 si la organización no tiene delegación", async () => {
    const { cred } = mockCredenciales(null)

    const { status } = await parseResponse(await POST(post({ accion: "aprobar" }), params))

    expect(status).toBe(404)
    expect(cred.update).not.toHaveBeenCalled()
  })

  it("400 con una acción desconocida", async () => {
    const { cred } = mockCredenciales(FILA)

    const { status } = await parseResponse(await POST(post({ accion: "borrar" }), params))

    expect(status).toBe(400)
    expect(cred.update).not.toHaveBeenCalled()
  })

  it("sin superadmin no lee ni escribe", async () => {
    vi.mocked(requireSuperadmin).mockResolvedValue({
      error: NextResponse.json({ error: "No autorizado" }, { status: 403 }),
    } as any)
    const { cred } = mockCredenciales(FILA)

    const { status } = await parseResponse(await POST(post({ accion: "aprobar" }), params))

    expect(status).toBe(403)
    expect(cred.update).not.toHaveBeenCalled()
  })

  describe("aviso al taller", () => {
    it("al aprobar le avisa al taller y se lo confirma al superadmin", async () => {
      mockCredenciales(FILA, { ...FILA, estado: "conectado" })

      const { body } = await parseResponse(await POST(post({ accion: "aprobar" }), params))

      expect(avisarDelegacionAprobada).toHaveBeenCalledExactlyOnceWith({ organizationId: "org-1", cuit: "30710955057" })
      expect(body.message).toBe("Delegación aprobada. Ya le avisamos al taller.")
    })

    it("si el aviso no salió, la aprobación queda y el superadmin se entera", async () => {
      vi.mocked(avisarDelegacionAprobada).mockResolvedValue(false)
      mockCredenciales(FILA, { ...FILA, estado: "conectado" })

      const { status, body } = await parseResponse(await POST(post({ accion: "aprobar" }), params))

      expect(status).toBe(200)
      expect(body.delegacion.estado).toBe("conectado")
      expect(body.message).toContain("no pudimos avisarle al taller")
    })

    it("aprobar una delegación que ya estaba aprobada no avisa de nuevo", async () => {
      mockCredenciales({ ...FILA, estado: "conectado" }, { ...FILA, estado: "conectado" })

      await POST(post({ accion: "aprobar" }), params)

      expect(avisarDelegacionAprobada).not.toHaveBeenCalled()
    })

    it("rechazar no manda el aviso de aprobación", async () => {
      mockCredenciales(FILA, { ...FILA, estado: "error" })

      await POST(post({ accion: "rechazar" }), params)

      expect(avisarDelegacionAprobada).not.toHaveBeenCalled()
    })

    it("no avisa si la aprobación no se guardó", async () => {
      mockCredenciales(FILA, null)

      await POST(post({ accion: "aprobar" }), params)

      expect(avisarDelegacionAprobada).not.toHaveBeenCalled()
    })
  })
})

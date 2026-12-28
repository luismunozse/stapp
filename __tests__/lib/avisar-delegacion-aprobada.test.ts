import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock, mockSupabaseFrom } from "../api/helpers"

vi.mock("@/lib/email/index", () => ({
  sendPlatform: vi.fn(),
}))

import { sendPlatform } from "@/lib/email/index"
import { avisarDelegacionAprobada } from "@/lib/facturacion/avisar-delegacion-aprobada"
import { AJUSTES, hrefDeAjuste } from "@/components/configuracion/ajustes"

const ORG = { nombre: "taller-uno", nombre_mostrar: "Taller Uno", slug: "uno" }
const ADMINS = [
  { id: "u-1", nombre: "Ana", email: "ana@example.com" },
  { id: "u-2", nombre: "Beto", email: "beto@example.com" },
]
const datos = { organizationId: "org-1", cuit: "30710955057" }

function mockTablas({
  admins = ADMINS as unknown,
  org = ORG as unknown,
  errorUsuarios = null as unknown,
  errorAvisos = null as unknown,
} = {}) {
  const users = createChainMock(admins, errorUsuarios)
  const organizations = createChainMock(org, null)
  const avisos = createChainMock(null, errorAvisos)
  mockSupabaseFrom({ users, organizations, user_notifications: avisos })
  return { users, avisos }
}

const correos = () => vi.mocked(sendPlatform).mock.calls.map(([msg]) => msg)

describe("avisarDelegacionAprobada", () => {
  let consola: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(sendPlatform).mockResolvedValue({ id: "m1", proveedor: "envialosimple" } as any)
    consola = vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => consola.mockRestore())

  it("deja un aviso en la campanita de cada administrador, con el enlace a la tarjeta de ARCA", async () => {
    const { avisos } = mockTablas()

    expect(await avisarDelegacionAprobada(datos)).toBe(true)

    const filas = avisos.insert.mock.calls[0][0]
    expect(filas.map((f: any) => f.user_id)).toEqual(["u-1", "u-2"])
    expect(filas[0]).toMatchObject({
      organization_id: "org-1",
      type: "FACTURACION_ARCA",
      action_url: hrefDeAjuste(AJUSTES.find((a) => a.id === "arca")!),
    })
    expect(filas[0].body).toContain("30710955057")
    expect(filas[0].body).toContain("Probar conexión")
  })

  it("le manda el correo a cada administrador, con el enlace a su propio taller", async () => {
    mockTablas()

    await avisarDelegacionAprobada(datos)

    expect(correos().map((m) => m.to)).toEqual(["ana@example.com", "beto@example.com"])
    expect(correos()[0].html).toContain("https://uno.")
  })

  it("solo busca administradores activos del taller", async () => {
    const { users } = mockTablas()

    await avisarDelegacionAprobada(datos)

    expect(users.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(users.eq).toHaveBeenCalledWith("rol", "ADMIN")
    expect(users.is).toHaveBeenCalledWith("deleted_at", null)
    expect(users.is).toHaveBeenCalledWith("acceso_bloqueado_at", null)
  })

  it("si un correo falla, el resto sale igual", async () => {
    mockTablas()
    vi.mocked(sendPlatform).mockRejectedValueOnce(new Error("rebotó"))

    expect(await avisarDelegacionAprobada(datos)).toBe(true)

    expect(correos()).toHaveLength(2)
    expect(consola).toHaveBeenCalled()
  })

  it("si falla la campanita, el correo sale igual", async () => {
    mockTablas({ errorAvisos: { message: "sin tabla" } })

    expect(await avisarDelegacionAprobada(datos)).toBe(true)

    expect(correos()).toHaveLength(2)
    expect(consola).toHaveBeenCalled()
  })

  it("devuelve false si no salió por ningún lado", async () => {
    mockTablas({ errorAvisos: { message: "sin tabla" } })
    vi.mocked(sendPlatform).mockRejectedValue(new Error("caído"))

    expect(await avisarDelegacionAprobada(datos)).toBe(false)
  })

  it("devuelve false si el taller no tiene administradores activos", async () => {
    const { avisos } = mockTablas({ admins: [] })

    expect(await avisarDelegacionAprobada(datos)).toBe(false)

    expect(avisos.insert).not.toHaveBeenCalled()
    expect(sendPlatform).not.toHaveBeenCalled()
  })

  it("nunca lanza: si no puede leer los usuarios devuelve false", async () => {
    mockTablas({ admins: null, errorUsuarios: { message: "timeout" } })

    expect(await avisarDelegacionAprobada(datos)).toBe(false)
    expect(consola).toHaveBeenCalled()
  })
})

// @vitest-environment node
import { readFileSync } from "node:fs"
import { describe, it, expect, vi, beforeEach } from "vitest"
import { auth } from "@/lib/auth"
import { supabaseAdmin } from "@/lib/supabase"
import { mockAuthSuccess, mockAuthError, mockSupabaseFrom, createChainMock } from "./helpers"

vi.mock("@/lib/account-deletion/export-archivos", async (original) => ({
  ...(await original<typeof import("@/lib/account-deletion/export-archivos")>()),
  listarArchivos: vi.fn(),
  buildArchivosStream: vi.fn(() => new Response("PK").body),
}))
import { buildArchivosStream, listarArchivos, type ArchivoTaller } from "@/lib/account-deletion/export-archivos"
import * as lista from "@/app/api/account/export/archivos/route"
import * as parte from "@/app/api/account/export/archivos/parte/route"

const MB = 1024 * 1024
const ARCHIVOS: ArchivoTaller[] = [1, 2, 3].map((n) => ({
  clave: `f${n}`, nombre: `f${n}.jpg`, bytes: 60 * MB, creado: `2026-01-0${n}`, fuente: { bucket: "fotos-ordenes", path: `o1/${n}.jpg` },
}))

const pedirParte = (n?: string) => parte.GET(new Request(`http://localhost/api/account/export/archivos/parte${n === undefined ? "" : `?n=${n}`}`) as never)
const RUTAS: Array<[string, () => Promise<Response>]> = [["lista", () => lista.GET()], ["parte", () => pedirParte("1")]]

function setup(org: Record<string, unknown> | null = { id: "o1", nombre: "Taller Uno", slug: "taller-uno" }) {
  const audit = createChainMock(null, null)
  mockSupabaseFrom({ organizations: createChainMock(org, null), audit_logs: audit })
  return { audit }
}

describe("respaldo de fotos y archivos", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(listarArchivos).mockResolvedValue(ARCHIVOS)
  })

  describe.each(RUTAS)("acceso a la %s", (_nombre, pedir) => {
    it("sin sesión: 401", async () => {
      mockAuthError()
      expect((await pedir()).status).toBe(401)
      expect(supabaseAdmin.from).not.toHaveBeenCalled()
    })
    it.each(["TECNICO", "VENDEDOR"])("un %s recibe 403", async (role) => {
      mockAuthSuccess({ organizationId: "o1", role })
      setup()
      expect((await pedir()).status).toBe(403)
      expect(listarArchivos).not.toHaveBeenCalled()
    })
    it.each([{ isSuperadmin: true }, { isImpersonating: true }])("sesión %o: 403", async (flag) => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "u1", organizationId: "o1", role: "ADMIN", email: "test@test.com", ...flag },
        expires: new Date(Date.now() + 86400000).toISOString(),
      } as never)
      setup()
      expect((await pedir()).status).toBe(403)
      expect(listarArchivos).not.toHaveBeenCalled()
    })
    it("si falla la lectura responde 500, no una lista vacía", async () => {
      mockAuthSuccess({ organizationId: "o1", role: "ADMIN" })
      setup()
      vi.mocked(listarArchivos).mockRejectedValue(new Error("caída"))
      expect((await pedir()).status).toBe(500)
    })
  })

  it("la lista dice cuántas partes hay y cuánto pesan, del taller de la sesión", async () => {
    mockAuthSuccess({ organizationId: "o1", role: "ADMIN" })
    setup()
    const res = await lista.GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      archivos: 3,
      bytes: 180 * MB,
      partes: [1, 2, 3].map((n) => ({ n, archivos: 1, bytes: 60 * MB })),
    })
    expect(listarArchivos).toHaveBeenCalledWith("o1")
  })

  it("taller sin fotos: lista vacía", async () => {
    mockAuthSuccess({ organizationId: "o1", role: "ADMIN" })
    setup()
    vi.mocked(listarArchivos).mockResolvedValue([])
    expect(await (await lista.GET()).json()).toEqual({ archivos: 0, bytes: 0, partes: [] })
  })

  it("baja la parte pedida, con nombre propio y en la auditoría", async () => {
    mockAuthSuccess({ organizationId: "o1", role: "ADMIN" })
    const { audit } = setup()
    const res = await pedirParte("2")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("application/zip")
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="fotos-taller-uno-parte-2-de-3-\d{4}-\d{2}-\d{2}\.zip"$/)
    expect(buildArchivosStream).toHaveBeenCalledWith([ARCHIVOS[1]])
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ organization_id: "o1", action: "EXPORT", changes: expect.objectContaining({ parte: "2 de 3" }) })
    )
  })

  it.each([undefined, "", "0", "4", "-1", "1.5", "abc"])("la parte %o no existe: 404 y no se arma nada", async (n) => {
    mockAuthSuccess({ organizationId: "o1", role: "ADMIN" })
    const { audit } = setup()
    expect((await pedirParte(n)).status).toBe(404)
    expect(buildArchivosStream).not.toHaveBeenCalled()
    expect(audit.insert).not.toHaveBeenCalled()
  })

  it("el tiempo de cada ruta coincide con vercel.json (el glob general corta a los 30 s)", () => {
    const { functions } = JSON.parse(readFileSync("vercel.json", "utf8"))
    expect(parte.maxDuration).toBe(240)
    expect(functions["app/api/account/export/archivos/parte/route.ts"].maxDuration).toBe(parte.maxDuration)
    expect(functions["app/api/account/export/archivos/route.ts"].maxDuration).toBe(lista.maxDuration)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createChainMock, mockSupabaseFrom, parseResponse } from "./helpers"

vi.mock("@/lib/cron-auth", () => ({ requireCronAuth: vi.fn(() => null) }))
vi.mock("@/lib/mantenimientos/generar.server", async (original) => ({
  ...(await original<typeof import("@/lib/mantenimientos/generar.server")>()),
  generarOrdenDeMantenimiento: vi.fn(),
}))

import { GET } from "@/app/api/cron/mantenimientos/route"
import { requireCronAuth } from "@/lib/cron-auth"
import { generarOrdenDeMantenimiento } from "@/lib/mantenimientos/generar.server"

const generar = vi.mocked(generarOrdenDeMantenimiento)
const fila = (id: string, cambios: Record<string, unknown> = {}) => ({
  id, organization_id: "org-1", proxima_fecha: "2027-01-05",
  organizations: { zona_horaria: "America/Argentina/Buenos_Aires" }, ...cambios,
})
const correr = (query = "") => GET(new Request(`http://localhost/api/cron/mantenimientos${query}`))

function conFilas(filas: unknown[]) {
  const mantenimientos = createChainMock(filas)
  mockSupabaseFrom({ mantenimientos })
  return mantenimientos
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireCronAuth).mockReturnValue(null)
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2027-01-05T11:00:00Z")) // 08:00 en Buenos Aires
  generar.mockResolvedValue("creada")
})
afterEach(() => vi.useRealTimers())

describe("tarea de mantenimientos", () => {
  it("exige autorización", async () => {
    vi.mocked(requireCronAuth).mockReturnValue(Response.json({ error: "no" }, { status: 401 }) as any)
    expect((await correr()).status).toBe(401)
    expect(generar).not.toHaveBeenCalled()
  })

  it("genera los que vencen hoy en el taller, solo activos y de talleres activos", async () => {
    const tabla = conFilas([fila("m1")])
    const { body } = await parseResponse(await correr())
    expect(generar).toHaveBeenCalledWith(expect.objectContaining({ id: "m1" }), "2027-01-05")
    expect(body).toMatchObject({ success: true, creadas: 1, sinCupo: 0, errores: 0 })
    expect(tabla.eq).toHaveBeenCalledWith("activo", true)
    expect(tabla.eq).toHaveBeenCalledWith("organizations.activo", true)
    expect(tabla.is).toHaveBeenCalledWith("organizations.deleted_at", null)
  })

  it("espera a las 8 de la mañana de cada taller", async () => {
    conFilas([fila("ar"), fila("mx", { organizations: { zona_horaria: "America/Mexico_City" } })])
    await correr()
    expect(generar.mock.calls.map((c) => (c[0] as any).id)).toEqual(["ar"])
  })

  it("no adelanta el de mañana, ni corriéndola a mano", async () => {
    vi.setSystemTime(new Date("2027-01-05T02:00:00Z")) // en Buenos Aires todavía es 4
    conFilas([fila("m1")])
    expect((await correr("?force=1")).status).toBe(200)
    expect(generar).not.toHaveBeenCalled()
  })

  it("a mano no espera la hora", async () => {
    vi.setSystemTime(new Date("2027-01-05T04:00:00Z")) // 01:00 en Buenos Aires
    conFilas([fila("m1")])
    await correr("?force=1")
    expect(generar).toHaveBeenCalledTimes(1)
  })

  it("si uno falla, sigue con los demás y lo cuenta", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    conFilas([fila("m1"), fila("m2"), fila("m3")])
    generar.mockRejectedValueOnce(new Error("caída")).mockResolvedValueOnce("sin_cupo")
    const { body } = await parseResponse(await correr())
    expect(generar).toHaveBeenCalledTimes(3)
    expect(body).toMatchObject({ creadas: 1, sinCupo: 1, errores: 1 })
  })

  it("corta por tiempo y lo informa: lo que falta sale en la hora siguiente", async () => {
    conFilas([fila("m1"), fila("m2")])
    generar.mockImplementation(async () => { vi.setSystemTime(Date.now() + 50_000); return "creada" })
    const { body } = await parseResponse(await correr())
    expect(generar).toHaveBeenCalledTimes(1)
    expect(body).toMatchObject({ creadas: 1, cortadoPorTiempo: true })
  })

  it("una zona horaria inválida no frena la corrida", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    conFilas([fila("m1", { organizations: { zona_horaria: "Marte/Base" } })])
    await correr()
    expect(generar).toHaveBeenCalledTimes(1)
  })

  it("está programada cada hora", () => {
    const { crons } = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8"))
    expect(crons).toContainEqual({ path: "/api/cron/mantenimientos", schedule: "0 * * * *" })
  })
})

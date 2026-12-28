// @vitest-environment node
/**
 * GET /api/caja mirando "Todas las sucursales" con más de una caja abierta: la consulta esperaba
 * una sola fila, descartaba el error y la pantalla decía "Caja cerrada".
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { cookies } from "next/headers"
import { mockAuthSuccess, createGetRequest, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/caja-utils", async (orig) => ({
  ...(await orig<typeof import("@/lib/caja-utils")>()),
  fetchMovimientosDia: vi.fn().mockResolvedValue([]),
}))

import { GET } from "@/app/api/caja/route"

const sesion = (id: string, sucursalId: string, sucursal: string, nombre: string, openedAt: string) => ({
  id,
  organization_id: "org-1",
  sucursal_id: sucursalId,
  estado: "ABIERTA",
  saldo_inicial: "1000",
  opened_at: openedAt,
  usuario: { id: `u-${id}`, nombre },
  sucursales: { nombre: sucursal },
})

const CENTRO = sesion("s-centro", "suc-A", "Centro", "Ana", "2026-12-27T12:00:00Z")
const NORTE = sesion("s-norte", "suc-B", "Norte", "Beto", "2026-12-27T13:00:00Z")

function montar(sesiones: Array<Record<string, unknown>>, opciones = {}) {
  montarSupabaseEnMemoria(
    {
      sesiones_caja: sesiones,
      organizations: [{ id: "org-1", zona_horaria: "America/Argentina/Buenos_Aires", vendedores_manejan_caja: true }],
      ordenes_servicio: [],
    },
    opciones,
  )
}

const pedir = async () => parseResponse(await GET(createGetRequest("http://localhost:3000/api/caja?fecha=2026-12-27")))

describe("GET /api/caja: cajas abiertas", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", userId: "adm" })
    vi.mocked(cookies).mockResolvedValue({ get: vi.fn(() => undefined), set: vi.fn() } as any)
  })

  it("con dos abiertas trae las dos, con su sucursal y quién la abrió", async () => {
    montar([NORTE, CENTRO])

    const { status, body } = await pedir()

    expect(status).toBe(200)
    expect(body.sesionesAbiertas).toEqual([
      { id: "s-centro", sucursal: "Centro", saldoInicial: 1000, openedAt: "2026-12-27T12:00:00Z", usuarioApertura: { id: "u-s-centro", nombre: "Ana" } },
      { id: "s-norte", sucursal: "Norte", saldoInicial: 1000, openedAt: "2026-12-27T13:00:00Z", usuarioApertura: { id: "u-s-norte", nombre: "Beto" } },
    ])
  })

  it("sin cajas abiertas trae una lista vacía", async () => {
    montar([{ ...CENTRO, estado: "CERRADA" }])
    expect((await pedir()).body.sesionesAbiertas).toEqual([])
  })

  it("si no se pudo leer, no dice que está cerrada", async () => {
    const registro = vi.spyOn(console, "error").mockImplementation(() => {})
    montar([CENTRO], { errorDeLectura: { sesiones_caja: { code: "57014", message: "timeout" } } })

    const { status, body } = await pedir()

    expect(status).toBe(200)
    expect(body.sesionesAbiertas).toBeNull()
    registro.mockRestore()
  })
})

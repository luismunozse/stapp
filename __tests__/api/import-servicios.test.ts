// @vitest-environment node
/**
 * Importar servicios desde Excel/CSV: alta con los mismos números que el resto
 * de las importaciones, códigos automáticos que siguen el patrón del catálogo,
 * duplicados (código o nombre) salteados y solo un ADMIN puede importar.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  mockAuthSuccess,
  createChainMock,
  mockSupabaseFrom,
  createPostRequest,
  parseResponse,
} from "./helpers"

vi.mock("@/lib/subscriptions", () => ({
  hasPlanFeature: vi.fn().mockResolvedValue(true),
  checkPlanLimit: vi.fn().mockResolvedValue({ allowed: true }),
}))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  uploadImportFile: vi.fn().mockResolvedValue({ path: "imports/x.csv" }),
}))
vi.mock("@/lib/plan-limits", () => ({
  enforcePlanLimit: vi.fn().mockResolvedValue(null),
}))

import { POST as EXECUTE } from "@/app/api/import/execute/route"
import { POST as PREVIEW } from "@/app/api/import/preview/route"

function body(csv: string) {
  return {
    file: Buffer.from(csv, "utf-8").toString("base64"),
    mime: "text/csv",
    filename: "servicios.csv",
    entityType: "SERVICIOS",
  }
}

function prepararServicios(existentes: Array<{ codigo: string; nombre: string }>) {
  const servicios = createChainMock(existentes)
  servicios.insert.mockImplementation(() => createChainMock([]))
  const importaciones = createChainMock({ id: "imp-1" })
  mockSupabaseFrom({ servicios, importaciones })
  return { servicios, importaciones }
}

describe("Importar servicios", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
  })

  it("crea los servicios con precio, duración y código del patrón del catálogo", async () => {
    const { servicios, importaciones } = prepararServicios([{ codigo: "SRV-007", nombre: "Cambio de batería" }])

    const csv =
      "Servicio;Precio;Categoría;Duración (min);Código\n" +
      "Cambio de pantalla;35.000;Pantallas;60;\n" +
      "Limpieza de placa;12.500,50;;0;\n" +
      "Diagnóstico;;;;DIAG-1\n"
    const { status, body: res } = await parseResponse(await EXECUTE(createPostRequest(body(csv))))

    expect(status).toBe(200)
    expect(res.results).toMatchObject({ success: 3, skipped: 0, errors: 0, sinPrecio: 1 })
    const payloads = servicios.insert.mock.calls[0][0] as Array<Record<string, unknown>>
    expect(payloads).toEqual([
      expect.objectContaining({ codigo: "SRV-008", nombre: "Cambio de pantalla", precio: 35000, categoria: "Pantallas", duracion_estimada_min: 60, organization_id: "org-1", activo: true, moneda: null }),
      expect.objectContaining({ codigo: "SRV-009", nombre: "Limpieza de placa", precio: 12500.5, categoria: null, duracion_estimada_min: null }),
      expect.objectContaining({ codigo: "DIAG-1", nombre: "Diagnóstico", precio: 0 }),
    ])
    expect(importaciones.insert).toHaveBeenCalledWith(expect.objectContaining({ entity_type: "SERVICIOS", success_count: 3 }))
  })

  it("saltea los que ya existen por código o por nombre (sin tildes) y los repetidos del archivo", async () => {
    const { servicios } = prepararServicios([{ codigo: "SRV-001", nombre: "Diagnóstico" }])

    const csv =
      "codigo,nombre,precio\n" +
      "SRV-001,Otro nombre,100\n" +
      ",diagnostico,100\n" +
      ",Cambio de pin de carga,200\n" +
      ",Cambio de pin de carga,250\n"
    const { body: res } = await parseResponse(await EXECUTE(createPostRequest(body(csv))))

    expect(res.results).toMatchObject({ success: 1, skipped: 3, errors: 0 })
    expect(res.results.skippedDetails.map((s: { row: number; reason: string }) => [s.row, s.reason])).toEqual([
      [2, "Ya existe un servicio con ese código"],
      [3, "Ya existe un servicio con ese nombre"],
      [5, "Nombre repetido dentro del archivo"],
    ])
    const payloads = servicios.insert.mock.calls[0][0] as Array<Record<string, unknown>>
    expect(payloads).toEqual([expect.objectContaining({ codigo: "SRV-002", nombre: "Cambio de pin de carga", precio: 200 })])
  })

  it("no duplica un servicio que está después de los primeros 1.000", async () => {
    const existentes = Array.from({ length: 1200 }, (_, i) => ({
      codigo: `SRV-${String(i + 1).padStart(4, "0")}`,
      nombre: `Servicio ${i + 1}`,
    }))
    // Como PostgREST: nunca más de 1.000 filas por pedido, aunque no se pida un rango.
    const servicios = createChainMock([])
    servicios.insert.mockImplementation(() => createChainMock([]))
    let desde = 0
    let hasta = 999
    servicios.range.mockImplementation((a: number, b: number) => {
      desde = a
      hasta = b
      return servicios
    })
    servicios.then = (resolve: (r: unknown) => unknown) =>
      Promise.resolve({ data: existentes.slice(desde, Math.min(hasta + 1, desde + 1000)), error: null }).then(resolve)
    mockSupabaseFrom({ servicios, importaciones: createChainMock({ id: "imp-1" }) })

    const csv = "nombre,precio\nServicio 5,100\nServicio 1150,100\nServicio nuevo,100\n"
    const { body: res } = await parseResponse(await EXECUTE(createPostRequest(body(csv))))

    expect(res.results).toMatchObject({ success: 1, skipped: 2, errors: 0 })
    const payloads = servicios.insert.mock.calls[0][0] as Array<Record<string, unknown>>
    expect(payloads.map((p) => [p.codigo, p.nombre])).toEqual([["SRV-1201", "Servicio nuevo"]])
  })

  it("informa la fila con precio o duración inválidos y no la crea", async () => {
    const { servicios } = prepararServicios([])

    const csv = "nombre,precio,duracion\nBueno,100,30\nMalo,abc,\nMedia hora,100,30.5\n"
    const { body: res } = await parseResponse(await EXECUTE(createPostRequest(body(csv))))

    expect(res.results).toMatchObject({ success: 1, errors: 2 })
    expect(res.results.errorDetails.map((e: { row: number; column?: string }) => [e.row, e.column])).toEqual([
      [3, "precio"],
      [4, "duracionMin"],
    ])
    expect((servicios.insert.mock.calls[0][0] as unknown[]).length).toBe(1)
  })

  it("pide las columnas nombre y precio", async () => {
    prepararServicios([])
    const { status, body: res } = await parseResponse(await PREVIEW(createPostRequest(body("nombre,categoria\nA,B\n"))))
    expect(status).toBe(400)
    expect(res.error).toMatch(/precio/)
  })

  it.each(["TECNICO", "VENDEDOR"])("un %s no puede importar servicios", async (role) => {
    mockAuthSuccess({ role, organizationId: "org-1" })
    const { servicios } = prepararServicios([])
    const csv = "nombre,precio\nA,1\n"

    const pre = await parseResponse(await PREVIEW(createPostRequest(body(csv))))
    const exe = await parseResponse(await EXECUTE(createPostRequest(body(csv))))

    expect(pre.status).toBe(403)
    expect(exe.status).toBe(403)
    expect(servicios.insert).not.toHaveBeenCalled()
  })
})

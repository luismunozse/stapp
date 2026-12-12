import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest, parseResponse } from "./helpers"
import { GET, POST } from "@/app/api/servicios/plantilla/route"

const URL_PLANTILLA = "http://localhost:3000/api/servicios/plantilla"

describe("GET /api/servicios/plantilla", () => {
  beforeEach(() => vi.clearAllMocks())

  it("rechaza a quien no es ADMIN", async () => {
    mockAuthSuccess({ role: "TECNICO" })
    expect((await GET()).status).toBe(403)
  })

  it("devuelve los sugeridos del rubro y marca los ya cargados", async () => {
    mockAuthSuccess({ organizationId: "org-1", role: "ADMIN" })
    mockSupabaseFrom({
      organizations: createChainMock({ rubro: "automotor" }),
      servicios: createChainMock([{ codigo: "SRV-001", nombre: "cambio de bateria" }]),
    })

    const { status, body } = await parseResponse(await GET())

    expect(status).toBe(200)
    expect(body.rubro.id).toBe("automotor")
    const bateria = body.sugeridos.find((s: any) => s.nombre === "Cambio de batería")
    expect(bateria.yaCargado).toBe(true)
    expect(body.sugeridos.filter((s: any) => s.yaCargado)).toHaveLength(1)
  })
})

describe("POST /api/servicios/plantilla", () => {
  beforeEach(() => vi.clearAllMocks())

  it("rechaza a quien no es ADMIN", async () => {
    mockAuthSuccess({ role: "VENDEDOR" })
    const res = await POST(createPostRequest({ items: [{ nombre: "X", precio: 1 }] }, URL_PLANTILLA))
    expect(res.status).toBe(403)
  })

  it("valida precio negativo y lista vacía", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    mockSupabaseFrom({ servicios: createChainMock([]) })
    expect((await POST(createPostRequest({ items: [] }, URL_PLANTILLA))).status).toBe(400)
    expect((await POST(createPostRequest({ items: [{ nombre: "X", precio: -1 }] }, URL_PLANTILLA))).status).toBe(400)
  })

  it("crea con códigos consecutivos y omite nombres repetidos", async () => {
    mockAuthSuccess({ organizationId: "org-1", role: "ADMIN" })
    const chain = createChainMock([{ codigo: "SRV-004", nombre: "Diagnóstico" }])
    mockSupabaseFrom({ servicios: chain })

    const { status, body } = await parseResponse(
      await POST(
        createPostRequest(
          {
            items: [
              { nombre: "diagnostico", precio: 100 },
              { nombre: "Cambio de pila", categoria: "Relojes", duracionEstimadaMin: 10, precio: 5000 },
              { nombre: "Pulido", precio: 0 },
              { nombre: "pulido ", precio: 10 },
            ],
          },
          URL_PLANTILLA
        )
      )
    )

    expect(status).toBe(201)
    expect(chain.insert).toHaveBeenCalledWith([
      expect.objectContaining({ organization_id: "org-1", codigo: "SRV-005", nombre: "Cambio de pila", categoria: "Relojes", duracion_estimada_min: 10, precio: 5000, moneda: null }),
      expect.objectContaining({ codigo: "SRV-006", nombre: "Pulido", categoria: null, duracion_estimada_min: null, precio: 0 }),
    ])
    // El mock devuelve la misma fila para el insert: lo que importa es lo omitido.
    expect(body.omitidos).toBe(2)
  })

  it("si todos existen no inserta nada", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const chain = createChainMock([{ codigo: "SRV-001", nombre: "Pulido" }])
    mockSupabaseFrom({ servicios: chain })
    const { status, body } = await parseResponse(
      await POST(createPostRequest({ items: [{ nombre: "Pulido", precio: 1 }] }, URL_PLANTILLA))
    )
    expect(status).toBe(200)
    expect(body).toEqual({ creados: 0, omitidos: 1 })
    expect(chain.insert).not.toHaveBeenCalled()
  })
})

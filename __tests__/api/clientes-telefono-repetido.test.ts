import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, createPostRequest, mockAuthSuccess, mockSupabaseFrom, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/plan-limits", async (original) => ({
  ...(await original<typeof import("@/lib/plan-limits")>()),
  enforcePlanLimit: vi.fn().mockResolvedValue(null),
}))

import { POST } from "@/app/api/clientes/route"
import { PUT } from "@/app/api/clientes/[id]/route"

// Un teléfono repetido no frena el alta: se avisa quién lo tiene y la persona
// decide. Desde la migración 468 la base ya no lo rechaza, así que el aviso
// depende de estas rutas.

const JUAN = { id: "c-juan", nombre: "Juan Pérez", telefono: "11 2345-6789" }
const NUEVO = { id: "c-nuevo", nombre: "Ana Gómez", telefono: "1123456789", organization_id: "org-1" }

/** `from("clientes")` devuelve cada cadena en orden; el resto de las tablas, su cadena fija. */
function clientesEnOrden(cadenas: ReturnType<typeof createChainMock>[], otras: Record<string, ReturnType<typeof createChainMock>> = {}) {
  mockSupabaseFrom(otras)
  const resto = vi.mocked(supabaseAdmin.from).getMockImplementation()!
  const cola = [...cadenas]
  vi.mocked(supabaseAdmin.from).mockImplementation((tabla: string) =>
    tabla === "clientes" ? (cola.shift() as any) : resto(tabla as any)
  )
}

const alta = (extra: Record<string, unknown> = {}) =>
  POST(createPostRequest({ nombre: "Ana Gómez", telefono: "1123456789", ...extra }))

const editar = (body: Record<string, unknown>) =>
  PUT(
    new Request("http://localhost:3000/api/clientes/c-ana", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "c-ana" }) }
  )

beforeEach(() => vi.clearAllMocks())

describe("POST /api/clientes con un teléfono que ya tiene otro cliente", () => {
  it("avisa quién lo tiene y no guarda nada", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const busqueda = createChainMock([JUAN])
    clientesEnOrden([busqueda])

    const { status, body } = await parseResponse(await alta())

    expect(status).toBe(409)
    expect(body).toEqual({
      error: "Ya existe un cliente con ese teléfono: Juan Pérez",
      code: "TELEFONO_REPETIDO",
      quienes: "Juan Pérez",
    })
    expect(busqueda.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(busqueda.insert).not.toHaveBeenCalled()
  })

  it("si la persona confirma, lo guarda sin volver a preguntar", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const insercion = createChainMock(NUEVO)
    clientesEnOrden([insercion])

    const { status, body } = await parseResponse(await alta({ permitirTelefonoRepetido: true }))

    expect(status).toBe(201)
    expect(body.id).toBe("c-nuevo")
    expect(insercion.insert).toHaveBeenCalledWith(expect.objectContaining({ telefono: "1123456789" }))
    expect(insercion.insert.mock.calls[0][0]).not.toHaveProperty("permitirTelefonoRepetido")
  })

  it("un teléfono libre se guarda como siempre", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    // La base trae un candidato parecido, pero no es el mismo número.
    clientesEnOrden([createChainMock([{ ...JUAN, telefono: "2223456789" }]), createChainMock(NUEVO)])

    expect((await alta()).status).toBe(201)
  })

  it("si no se puede comprobar, no guarda a ciegas", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    mockAuthSuccess({ role: "ADMIN" })
    const busqueda = createChainMock(null, { message: "sin conexión" })
    clientesEnOrden([busqueda])

    expect((await alta()).status).toBe(500)
    expect(busqueda.insert).not.toHaveBeenCalled()
  })

  it("a un técnico sin permiso para ver teléfonos no le dice de quién es", async () => {
    mockAuthSuccess({ role: "TECNICO" })
    clientesEnOrden([createChainMock([JUAN])], {
      organizations: createChainMock({ tecnicos_ven_telefono_clientes: false }),
    })

    const { status, body } = await parseResponse(await alta())

    expect(status).toBe(409)
    expect(body.code).toBe("TELEFONO_REPETIDO")
    expect(JSON.stringify(body)).not.toContain("Juan")
  })
})

describe("PUT /api/clientes/[id] con un teléfono que ya tiene otro cliente", () => {
  const ANA = createChainMock({ id: "c-ana", telefono: "1199998888" })

  it("avisa cuando se cambia el teléfono por uno repetido", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const busqueda = createChainMock([JUAN])
    clientesEnOrden([ANA, busqueda])

    const { status, body } = await parseResponse(await editar({ telefono: "1123456789" }))

    expect(status).toBe(409)
    expect(body.code).toBe("TELEFONO_REPETIDO")
    expect(busqueda.neq).toHaveBeenCalledWith("id", "c-ana")
  })

  it("si la persona confirma, lo guarda", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const cambio = createChainMock({ ...NUEVO, id: "c-ana" })
    clientesEnOrden([ANA, cambio])

    const res = await editar({ telefono: "1123456789", permitirTelefonoRepetido: true })

    expect(res.status).toBe(200)
    expect(cambio.update).toHaveBeenCalledWith({ telefono: "1123456789" })
  })

  it("editar otro dato de un cliente con teléfono repetido no vuelve a avisar", async () => {
    mockAuthSuccess({ role: "ADMIN" })
    const cambio = createChainMock({ ...NUEVO, id: "c-ana" })
    clientesEnOrden([createChainMock({ id: "c-ana", telefono: "11 2345-6789" }), cambio])

    const res = await editar({ nombre: "Ana María", telefono: "1123456789" })

    expect(res.status).toBe(200)
    expect(cambio.update).toHaveBeenCalled()
  })
})

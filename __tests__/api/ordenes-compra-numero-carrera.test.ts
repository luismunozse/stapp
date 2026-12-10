import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { mockAuthSuccess, createChainMock, createPostRequest, parseResponse } from "./helpers"
import { insertarOrdenCompraNumerada } from "@/lib/ordenes-compra/crear-cabecera"
import { POST } from "@/app/api/ordenes-compra/route"

// Auditoría 2026-12-09, sección 4 de inventario: get_next_oc_number devuelve
// MAX + 1 sin bloquear, así que dos altas simultáneas reciben el mismo número.
// El índice único rechaza a la segunda (23505) y el usuario veía un 500.

const choque = {
  code: "23505",
  message: 'duplicate key value violates unique constraint "ordenes_compra_organization_id_numero_oc_key"',
}

/** `from("ordenes_compra")` devuelve una cadena distinta en cada llamada. */
function ordenesEnSecuencia(...cadenas: any[]) {
  const pendientes = [...cadenas]
  const usadas: any[] = []
  vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
    if (tabla === "ordenes_compra") {
      const c = pendientes.shift() ?? createChainMock(null, { message: "sin más cadenas" })
      usadas.push(c)
      return c
    }
    if (tabla === "items_orden_compra") return createChainMock(null)
    return createChainMock(null, { message: `No mock for table: ${tabla}` })
  }) as any)
  return usadas
}

function numerosEnSecuencia(...numeros: string[]) {
  const rpc = vi.mocked(supabaseAdmin.rpc)
  rpc.mockReset()
  for (const n of numeros) rpc.mockResolvedValueOnce({ data: n, error: null } as any)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess({ role: "ADMIN" })
})

describe("insertarOrdenCompraNumerada", () => {
  it("si el número chocó vuelve a pedirlo y reintenta con el siguiente", async () => {
    numerosEnSecuencia("OC-0005", "OC-0006")
    const usadas = ordenesEnSecuencia(createChainMock(null, choque), createChainMock({ id: "oc-2", numero_oc: "OC-0006" }))

    const { data, error } = await insertarOrdenCompraNumerada("org-1", { estado: "BORRADOR" })

    expect(error).toBeNull()
    expect(data.numero_oc).toBe("OC-0006")
    expect(supabaseAdmin.rpc).toHaveBeenCalledTimes(2)
    expect(usadas[0].insert).toHaveBeenCalledWith(expect.objectContaining({ numero_oc: "OC-0005" }))
    expect(usadas[1].insert).toHaveBeenCalledWith(
      expect.objectContaining({ numero_oc: "OC-0006", organization_id: "org-1", estado: "BORRADOR" })
    )
  })

  it("un error que no es de número repetido no se reintenta", async () => {
    numerosEnSecuencia("OC-0005", "OC-0006")
    ordenesEnSecuencia(createChainMock(null, { code: "23503", message: "fk" }))

    const { data, error } = await insertarOrdenCompraNumerada("org-1", {})

    expect(data).toBeNull()
    expect(error.code).toBe("23503")
    expect(supabaseAdmin.rpc).toHaveBeenCalledTimes(1)
  })

  it("se rinde después de 5 choques seguidos y devuelve el error", async () => {
    numerosEnSecuencia("OC-1", "OC-2", "OC-3", "OC-4", "OC-5", "OC-6")
    ordenesEnSecuencia(...Array.from({ length: 6 }, () => createChainMock(null, choque)))

    const { data, error } = await insertarOrdenCompraNumerada("org-1", {})

    expect(data).toBeNull()
    expect(error.code).toBe("23505")
    expect(supabaseAdmin.rpc).toHaveBeenCalledTimes(5)
  })

  it("si falla el pedido del número devuelve ese error sin insertar", async () => {
    vi.mocked(supabaseAdmin.rpc).mockReset()
    vi.mocked(supabaseAdmin.rpc).mockResolvedValueOnce({ data: null, error: { message: "rpc caída" } } as any)
    const usadas = ordenesEnSecuencia(createChainMock({ id: "oc-1" }))

    const { error } = await insertarOrdenCompraNumerada("org-1", {})

    expect(error.message).toBe("rpc caída")
    expect(usadas).toHaveLength(0)
  })

  it("la organización del llamador pisa cualquier organization_id que venga en la cabecera", async () => {
    numerosEnSecuencia("OC-0001")
    const usadas = ordenesEnSecuencia(createChainMock({ id: "oc-1", numero_oc: "OC-0001" }))

    await insertarOrdenCompraNumerada("org-1", { organization_id: "org-ajena", numero_oc: "OC-9999" })

    expect(usadas[0].insert).toHaveBeenCalledWith(
      expect.objectContaining({ organization_id: "org-1", numero_oc: "OC-0001" })
    )
  })
})

describe("POST /api/ordenes-compra — dos altas al mismo tiempo", () => {
  const cuerpo = { items: [{ descripcion: "Pantalla", cantidadPedida: 2, precioUnitario: 1000 }] }

  it("la que perdió la carrera sale con el número siguiente en vez de un 500", async () => {
    numerosEnSecuencia("OC-0005", "OC-0006")
    ordenesEnSecuencia(
      createChainMock(null, choque),
      createChainMock({ id: "oc-2", numero_oc: "OC-0006", estado: "BORRADOR", subtotal: 2000, total: 2000 })
    )

    const { status, body } = await parseResponse(await POST(createPostRequest(cuerpo)))

    expect(status).toBe(201)
    expect(body.numeroOC).toBe("OC-0006")
  })

  it("otro error de base sigue siendo 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    numerosEnSecuencia("OC-0005")
    ordenesEnSecuencia(createChainMock(null, { code: "XX000", message: "boom" }))

    const res = await POST(createPostRequest(cuerpo))

    expect(res.status).toBe(500)
  })
})

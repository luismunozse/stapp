// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, createGetRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"
import { GET } from "@/app/api/catalogo/pedidos/route"

const reciente = new Date(Date.now() - 2 * 3600_000).toISOString()
const viejo = new Date(Date.now() - 72 * 3600_000).toISOString()

const fila = (over: Record<string, unknown>) => ({
  id: "c1",
  numero_cotizacion: "COT-0001",
  estado: "ENVIADA",
  total: "1500.00",
  notas: "Solicitud desde catálogo público",
  created_at: reciente,
  fecha_aprobacion: null,
  venta_id: null,
  public_token: "tok",
  cupon_codigo: null,
  cliente_id: "cl1",
  clientes: { id: "cl1", nombre: "Ana", telefono: "1122334455", email: null },
  items_cotizacion: [{ id: "i1", descripcion: "Funda", cantidad: 2, precio_unitario: "750", inventario_id: "inv1", catalogo_item_id: "cat1", variante_etiqueta: null }],
  ...over,
})

function preparar(filas: unknown[], ventas: unknown[] = [], nuevos = 0, vencidos = 0) {
  const lista = createChainMock(filas)
  const conteo = createChainMock(null, null, nuevos)
  const conteoVencidos = createChainMock(null, null, vencidos)
  let llamadas = 0
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    if (table === "catalogo_config") return createChainMock({ reserva_horas: 48 }) as any
    if (table === "ventas") return createChainMock(ventas) as any
    if (table === "cotizaciones") {
      llamadas++
      return (llamadas === 1 ? lista : llamadas === 2 ? conteo : conteoVencidos) as any
    }
    return createChainMock(null) as any
  })
  return { lista, conteo, conteoVencidos }
}

describe("GET /api/catalogo/pedidos", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
  })

  it("solo ADMIN", async () => {
    mockAuthSuccess({ role: "VENDEDOR", organizationId: "org-1" })
    const { status } = await parseResponse(await GET(createGetRequest("http://localhost/api/catalogo/pedidos")))
    expect(status).toBe(403)
  })

  it("lista los pendientes con su estado, la reserva y el contador de nuevos, solo de la org y del catálogo", async () => {
    const { lista } = preparar(
      [
        fila({}),
        fila({ id: "c2", numero_cotizacion: "COT-0002", created_at: viejo }),
        fila({ id: "c3", numero_cotizacion: "COT-0003", estado: "ACEPTADA", notas: "Lo retiro el viernes" }),
        fila({ id: "c4", numero_cotizacion: "COT-0004", estado: "ACEPTADA", venta_id: "v1" }),
      ],
      [{ id: "v1", numero_venta: 9, estado: "COMPLETADA" }],
      1,
      1,
    )

    const { status, body } = await parseResponse(await GET(createGetRequest("http://localhost/api/catalogo/pedidos")))

    expect(status).toBe(200)
    expect(body.nuevos).toBe(1)
    expect(body.vencidos).toBe(1)
    // El vencido (COT-0002) no tapa los vigentes: tiene su propio filtro.
    expect(body.pedidos.map((p: any) => [p.numero, p.estado])).toEqual([
      ["COT-0001", "nuevo"],
      ["COT-0003", "confirmado"],
    ])
    const [nuevo, confirmado] = body.pedidos
    expect(nuevo.reservaVenceAt).not.toBeNull()
    expect(nuevo.notas).toBeNull()
    expect(nuevo.total).toBe(1500)
    expect(nuevo.items[0]).toMatchObject({ descripcion: "Funda", cantidad: 2, precioUnitario: 750, inventarioId: "inv1" })
    expect(confirmado.reservaVenceAt).toBeNull()
    expect(confirmado.notas).toBe("Lo retiro el viernes")

    expect(lista.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(lista.eq).toHaveBeenCalledWith("origen", "CATALOGO_PUBLICO")
    expect(lista.in).toHaveBeenCalledWith("estado", ["ENVIADA", "ACEPTADA"])
  })

  it("cobrados: muestra la venta; una venta anulada no cuenta como cobrado", async () => {
    preparar(
      [fila({ estado: "ACEPTADA", venta_id: "v1" }), fila({ id: "c2", numero_cotizacion: "COT-0002", estado: "ACEPTADA", venta_id: "v2" })],
      [
        { id: "v1", numero_venta: 9, estado: "COMPLETADA" },
        { id: "v2", numero_venta: 10, estado: "ANULADA" },
      ],
    )
    const { body } = await parseResponse(await GET(createGetRequest("http://localhost/api/catalogo/pedidos?filtro=cobrados")))
    expect(body.pedidos).toHaveLength(1)
    expect(body.pedidos[0]).toMatchObject({ numero: "COT-0001", estado: "cobrado", venta: { id: "v1", numero: 9 } })
  })
})

describe("GET /api/catalogo/pedidos?filtro=vencidos", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", organizationId: "org-1" })
  })

  it("trae solo los ENVIADA con la reserva vencida", async () => {
    const { lista, conteoVencidos } = preparar([fila({ id: "c2", numero_cotizacion: "COT-0002", created_at: viejo })], [], 0, 1)
    const { status, body } = await parseResponse(await GET(createGetRequest("http://localhost/api/catalogo/pedidos?filtro=vencidos")))
    expect(status).toBe(200)
    expect(body.pedidos.map((p: any) => [p.numero, p.estado])).toEqual([["COT-0002", "vencido"]])
    expect(body.vencidos).toBe(1)
    expect(lista.eq).toHaveBeenCalledWith("estado", "ENVIADA")
    expect(lista.lte).toHaveBeenCalledWith("created_at", expect.any(String))
    expect(conteoVencidos.lte).toHaveBeenCalledWith("created_at", expect.any(String))
  })
})

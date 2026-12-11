import { describe, it, expect, beforeEach, vi } from "vitest"
import {
  mockAuthSuccess,
  mockSupabaseFrom,
  createChainMock,
  createPostRequest,
  parseResponse,
} from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

// La reserva del catálogo la toma un visitante anónimo. Si no hay forma de
// devolverla, cambiar "descuento" por "reserva" no arregla nada: el stock
// queda inmovilizado para siempre y el comprador sigue viendo "Agotado".
//
// La devolución la dispara el trigger cotizaciones_liberar_reserva_catalogo
// (migración 315) sobre la transición a estado terminal, así que ninguna de las
// cuatro rutas que matan una cotización tiene que acordarse de llamar. Lo que
// se prueba acá es lo que el trigger NO puede cubrir: que esas rutas sigan
// escribiendo la transición, y las reglas que viven en la app.

vi.mock("@/lib/orden-transicion", () => ({ transicionarOrden: vi.fn() }))
vi.mock("@/lib/audit", () => ({
  createAuditLogger: () => ({ create: vi.fn(), update: vi.fn(), delete: vi.fn() }),
}))
vi.mock("@/lib/cotizacion-aprobar-orden", () => ({
  aplicarAprobacionCotizacionAOrden: vi.fn(),
}))
vi.mock("@/lib/webhooks/dispatcher", () => ({ emitWebhookEvent: vi.fn() }))
vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn(() => Promise.resolve(true)) }))

function rpcNames() {
  return vi.mocked(supabaseAdmin.rpc).mock.calls.map((c) => c[0])
}

describe("liberación de la reserva del catálogo", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { ok: true }, error: null } as any)
  })

  // El codigo llega a produccion al mergear y la migracion 315 se corre A MANO
  // despues. Los dos estados del mundo tienen que liberar.
  describe("rechazo de una cotización ACEPTADA del catálogo", () => {
    function mockCotAceptadaCatalogo() {
      mockSupabaseFrom({
        cotizaciones: createChainMock({
          id: "cot-1",
          estado: "ACEPTADA",
          tipo: "ORDEN",
          origen: "CATALOGO_PUBLICO",
          organization_id: "org-1",
          created_by: "user-1",
          orden_id: null,
          iva_porcentaje: 0,
          descuento_global_tipo: "porcentaje",
          descuento_global_valor: 0,
          // Cotización real con ítems. El guard `tocaElInforme` (route.ts) solo
          // corre cuando el PUT manda items/veredicto/diagnosticoTecnico/
          // causaDano, y este test manda solo `estado`, así que no lo dispara
          // igual — se deja este valor porque modela una cotización real mejor
          // que un mock vacío.
          items_cotizacion: [{ id: "it-1" }],
        }),
      })
    }

    function reqRechazo() {
      return new Request("http://localhost/api/cotizaciones/cot-1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: "RECHAZADA" }),
      })
    }

    it("con la 315 aplicada deja que libere el trigger, sin tocar el camino viejo", async () => {
      // liberar_items_cotizacion libera LEAST(cantidad, stock_reservado) sobre
      // el global de la fila: correrla despues del trigger se come la reserva
      // de OTRA cotizacion. No es idempotente, por eso no puede ser respaldo
      // ciego.
      const { PUT } = await import("@/app/api/cotizaciones/[id]/route")
      mockCotAceptadaCatalogo()
      vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { ok: true }, error: null } as any)

      await PUT(reqRechazo(), { params: Promise.resolve({ id: "cot-1" }) })

      expect(rpcNames()).toContain("liberar_reserva_catalogo")
      expect(rpcNames()).not.toContain("liberar_items_cotizacion")
    })

    it("sin la 315 todavía aplicada cae al camino viejo y libera igual", async () => {
      const { PUT } = await import("@/app/api/cotizaciones/[id]/route")
      mockCotAceptadaCatalogo()
      vi.mocked(supabaseAdmin.rpc).mockImplementation((fn: string) => {
        if (fn === "liberar_reserva_catalogo") {
          return Promise.resolve({
            data: null,
            error: { code: "PGRST202", message: "Could not find the function" },
          }) as any
        }
        return Promise.resolve({ data: { ok: true }, error: null }) as any
      })

      await PUT(reqRechazo(), { params: Promise.resolve({ id: "cot-1" }) })

      expect(rpcNames()).toContain("liberar_items_cotizacion")
    })

    it("una cotización interna siempre usa el camino viejo, sin sondear", async () => {
      const { PUT } = await import("@/app/api/cotizaciones/[id]/route")
      mockSupabaseFrom({
        cotizaciones: createChainMock({
          id: "cot-2",
          estado: "ACEPTADA",
          tipo: "ORDEN",
          origen: null,
          organization_id: "org-1",
          created_by: "user-1",
          orden_id: null,
          iva_porcentaje: 0,
          descuento_global_tipo: "porcentaje",
          descuento_global_valor: 0,
          items_cotizacion: [{ id: "it-1" }],
        }),
      })
      vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { ok: true }, error: null } as any)

      await PUT(reqRechazo(), { params: Promise.resolve({ id: "cot-2" }) })

      expect(rpcNames()).toContain("liberar_items_cotizacion")
      expect(rpcNames()).not.toContain("liberar_reserva_catalogo")
    })
  })

  it("refuses to walk a rejected catalog quote back to a live state", async () => {
    // Al rechazar se devolvio el stock. Reabrirla deja una solicitud viva
    // reteniendo cero: el storefront ofrece unidades que esa solicitud cree
    // tener. Para el catalogo lo correcto es una solicitud nueva.
    const { PUT } = await import("@/app/api/cotizaciones/[id]/route")

    mockSupabaseFrom({
      cotizaciones: createChainMock({
        id: "cot-1",
        estado: "RECHAZADA",
        tipo: "PRESUPUESTO",
        origen: "CATALOGO_PUBLICO",
        organization_id: "org-1",
        created_by: "user-1",
        orden_id: null,
        iva_porcentaje: 0,
        descuento_global_tipo: "porcentaje",
        descuento_global_valor: 0,
      }),
    })

    const req = new Request("http://localhost/api/cotizaciones/cot-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ estado: "ENVIADA" }),
    })

    const res = await PUT(req, { params: Promise.resolve({ id: "cot-1" }) })
    const { status, body } = await parseResponse(res)

    expect(status).toBe(400)
    expect(body.error).toMatch(/rechazada/i)
  })

  it("still rejects from the public link (the release rides on the estado write)", async () => {
    // La liberación la hace el trigger de la migración 315 sobre el UPDATE de
    // estado, así que acá sólo se verifica que ese UPDATE siga ocurriendo: si
    // esta ruta dejara de escribir RECHAZADA, el trigger no tendría de qué
    // colgarse.
    const { POST } = await import("@/app/api/public/cotizaciones/[token]/rechazar/route")

    const cotChain = createChainMock({
      id: "cot-1",
      estado: "ENVIADA",
      orden_id: null,
      organization_id: "org-1",
    })
    mockSupabaseFrom({ cotizaciones: cotChain })

    const req = createPostRequest({ motivo: "no me sirve" })
    const res = await POST(req, { params: Promise.resolve({ token: "a".repeat(32) }) })

    expect(res.status).toBe(200)
    const updates = cotChain.update.mock.calls.map((c) => c[0])
    expect(updates.some((u: any) => u?.estado === "RECHAZADA")).toBe(true)
  })
})

describe("PUT /api/cotizaciones/[id] — editar items no borra la procedencia", () => {
  // El PUT borra todas las filas de items_cotizacion y reinserta. Si la
  // reinserción no repone catalogo_item_id / variante_id / variante_etiqueta,
  // después de cualquier edición de admin sobre una solicitud del catálogo la
  // restitución de variantes no matchea nada: el stock queda sin devolver.
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
    vi.mocked(supabaseAdmin.rpc).mockResolvedValue({ data: { ok: true }, error: null } as any)
  })

  it("carries catalogo_item_id, variante_id and variante_etiqueta onto the new rows", async () => {
    const { PUT } = await import("@/app/api/cotizaciones/[id]/route")

    const itemsChain = createChainMock([
      {
        id: "it-1",
        descripcion: "Pantalla — Rojo",
        costo_unitario: null,
        inventario_id: null,
        catalogo_item_id: "cat-1",
        variante_id: "var-1",
        variante_etiqueta: "Rojo",
      },
    ])

    mockSupabaseFrom({
      cotizaciones: createChainMock({
        id: "cot-1",
        estado: "ENVIADA",
        tipo: "PRESUPUESTO",
        organization_id: "org-1",
        created_by: "user-1",
        orden_id: null,
        iva_porcentaje: 0,
        descuento_global_tipo: "porcentaje",
        descuento_global_valor: 0,
      }),
      items_cotizacion: itemsChain,
    })

    const req = new Request("http://localhost/api/cotizaciones/cot-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          { id: "it-1", descripcion: "Pantalla — Rojo", cantidad: 2, precioUnitario: 100 },
        ],
      }),
    })

    await PUT(req, { params: Promise.resolve({ id: "cot-1" }) })

    const insertados = itemsChain.insert.mock.calls.at(-1)?.[0] as any[]
    expect(insertados).toBeDefined()
    expect(insertados[0]).toMatchObject({
      catalogo_item_id: "cat-1",
      variante_id: "var-1",
      variante_etiqueta: "Rojo",
    })
  })

  it("leaves the provenance columns null for a genuinely new line", async () => {
    const { PUT } = await import("@/app/api/cotizaciones/[id]/route")

    const itemsChain = createChainMock([])

    mockSupabaseFrom({
      cotizaciones: createChainMock({
        id: "cot-1",
        estado: "ENVIADA",
        tipo: "PRESUPUESTO",
        organization_id: "org-1",
        created_by: "user-1",
        orden_id: null,
        iva_porcentaje: 0,
        descuento_global_tipo: "porcentaje",
        descuento_global_valor: 0,
      }),
      items_cotizacion: itemsChain,
    })

    const req = new Request("http://localhost/api/cotizaciones/cot-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ descripcion: "Mano de obra", cantidad: 1, precioUnitario: 500 }],
      }),
    })

    await PUT(req, { params: Promise.resolve({ id: "cot-1" }) })

    const insertados = itemsChain.insert.mock.calls.at(-1)?.[0] as any[]
    expect(insertados[0].catalogo_item_id).toBeNull()
    expect(insertados[0].variante_id).toBeNull()
    expect(insertados[0].comentario_cliente).toBeNull()
    expect(insertados[0].adjuntos).toEqual([])
  })

  it("conserva el comentario y las fotos que mandó el cliente", async () => {
    const { PUT } = await import("@/app/api/cotizaciones/[id]/route")

    const itemsChain = createChainMock([
      {
        id: "it-1",
        descripcion: "Pantalla",
        costo_unitario: null,
        inventario_id: null,
        catalogo_item_id: "cat-1",
        variante_id: null,
        variante_etiqueta: null,
        comentario_cliente: "Es para el A52",
        adjuntos: ["https://x.test/catalogo/foto.jpg"],
      },
    ])
    mockSupabaseFrom({
      cotizaciones: createChainMock({
        id: "cot-1", estado: "ENVIADA", tipo: "PRESUPUESTO", organization_id: "org-1",
        created_by: "user-1", orden_id: null, iva_porcentaje: 0,
        descuento_global_tipo: "porcentaje", descuento_global_valor: 0,
      }),
      items_cotizacion: itemsChain,
    })

    const req = new Request("http://localhost/api/cotizaciones/cot-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ id: "it-1", descripcion: "Pantalla", cantidad: 1, precioUnitario: 100 }] }),
    })
    await PUT(req, { params: Promise.resolve({ id: "cot-1" }) })

    const insertados = itemsChain.insert.mock.calls.at(-1)?.[0] as any[]
    expect(insertados[0]).toMatchObject({
      comentario_cliente: "Es para el A52",
      adjuntos: ["https://x.test/catalogo/foto.jpg"],
    })
  })

  it("el cupón del catálogo (descuento fijo, 434) sigue descontado después de editar", async () => {
    const { PUT } = await import("@/app/api/cotizaciones/[id]/route")

    const cotizaciones = createChainMock({
      id: "cot-1", estado: "ENVIADA", tipo: "PRESUPUESTO", organization_id: "org-1",
      created_by: "user-1", orden_id: null, iva_porcentaje: 0,
      descuento_global_tipo: "fijo", descuento_global_valor: 2000,
    })
    mockSupabaseFrom({ cotizaciones, items_cotizacion: createChainMock([]) })

    const req = new Request("http://localhost/api/cotizaciones/cot-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ descripcion: "Funda", cantidad: 2, precioUnitario: 5000 }] }),
    })
    await PUT(req, { params: Promise.resolve({ id: "cot-1" }) })

    const update = cotizaciones.update.mock.calls.at(-1)?.[0] as any
    expect(update.subtotal).toBe(10000)
    expect(update.total).toBe(8000)
  })
})

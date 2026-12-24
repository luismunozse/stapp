import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, act, fireEvent, within } from "@testing-library/react"
import React, { useEffect, useState } from "react"

// next/dynamic: carga el módulo real de forma asíncrona (como en el navegador).
vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<{ default: React.ComponentType<any> }>) =>
    function Dynamic(props: any) {
      const [Comp, setComp] = useState<React.ComponentType<any> | null>(null)
      useEffect(() => {
        let vivo = true
        loader().then((m) => { if (vivo) setComp(() => m.default) })
        return () => { vivo = false }
      }, [])
      return Comp ? <Comp {...props} /> : null
    },
}))

// Se captura el callback de polling para dispararlo a mano.
let pollCallback: (() => void) | null = null
vi.mock("@/hooks/use-visibility-polling", () => ({
  useVisibilityPolling: (cb: () => void, _ms: number, enabled: boolean) => {
    pollCallback = enabled ? cb : null
  },
}))

import { SeguimientoContent } from "@/components/seguimiento/seguimiento-content"

const ordenBase = {
  id: "o1",
  numeroOrden: 7,
  codigoOrden: "ORD-0007",
  dispositivo: "Samsung A52",
  tipoDispositivo: "CELULAR",
  estado: "EN_REPARACION",
  problemaReportado: "No carga",
  fechaIngreso: "2026-11-01T10:00:00Z",
  cliente: { nombre: "Ana" },
  organizacion: { nombre: "Taller Centro" },
}

const timelinePayload = {
  timeline: [
    { id: "e1", type: "evento", eventType: "CAMBIO_ESTADO", estadoNuevo: "RECIBIDO", createdAt: "2026-11-01T10:00:00Z" },
    { id: "e2", type: "evento", eventType: "CAMBIO_ESTADO", estadoNuevo: "SIN_FALLA_DETECTADA", createdAt: "2026-11-02T10:00:00Z" },
  ],
}

type Respuesta = { status: number; body?: unknown } | "network"

function jsonResponse(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }))
}

let ordenRespuestas: Respuesta[] = []
const fetchMock = vi.fn((input: RequestInfo | URL) => {
  const url = String(input)
  if (url.endsWith("/timeline")) return jsonResponse(200, timelinePayload)
  if (url.endsWith("/photos")) return jsonResponse(200, { INGRESO: [], REPARACION: [], ENTREGA: [] })
  if (url.endsWith("/warranty")) return jsonResponse(200, { garantia: null })
  if (url.endsWith("/danos")) return jsonResponse(200, { danos: [], sinDanos: false, diagrama: "celular" })
  const r = ordenRespuestas.length > 1 ? ordenRespuestas.shift()! : ordenRespuestas[0]
  if (r === "network") return Promise.reject(new TypeError("Failed to fetch"))
  return jsonResponse(r.status, r.body ?? {})
})

function llamadas(sufijo: string) {
  return fetchMock.mock.calls.filter(([u]) => String(u).endsWith(sufijo)).length
}

async function poll() {
  await act(async () => { pollCallback?.() })
}

describe("SeguimientoContent", () => {
  beforeEach(() => {
    pollCallback = null
    fetchMock.mockClear()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("renderiza la línea de tiempo desde { timeline } con textos para el cliente", async () => {
    ordenRespuestas = [{ status: 200, body: ordenBase }]
    render(<SeguimientoContent token="tok" />)

    expect(await screen.findByText("Ingresó al taller")).toBeInTheDocument()
    expect(screen.getByText("Lo revisamos y no detectamos la falla reportada")).toBeInTheDocument()
    expect(screen.queryByText(/Estado cambiado de/)).not.toBeInTheDocument()
  })

  it("si un poll falla mantiene los datos, avisa discreto y se recupera", async () => {
    ordenRespuestas = [{ status: 200, body: ordenBase }, "network", { status: 500 }, { status: 200, body: ordenBase }]
    render(<SeguimientoContent token="tok" />)
    expect(await screen.findByText("ORD-0007")).toBeInTheDocument()

    await poll()
    expect(await screen.findByText(/Sin conexión, reintentando/)).toBeInTheDocument()
    expect(screen.getByText("ORD-0007")).toBeInTheDocument()
    expect(screen.queryByText("Orden no encontrada")).not.toBeInTheDocument()

    await poll()
    expect(screen.getByText("ORD-0007")).toBeInTheDocument()

    await poll()
    await waitFor(() => expect(screen.queryByText(/Sin conexión, reintentando/)).not.toBeInTheDocument())
    expect(screen.getByText("ORD-0007")).toBeInTheDocument()
  })

  it("no vuelve a pedir timeline/fotos/garantía en cada poll, sólo si cambia el estado", async () => {
    ordenRespuestas = [
      { status: 200, body: ordenBase },
      { status: 200, body: ordenBase },
      { status: 200, body: { ...ordenBase, estado: "REPARADO" } },
    ]
    render(<SeguimientoContent token="tok" />)
    expect(await screen.findByText("ORD-0007")).toBeInTheDocument()
    await waitFor(() => expect(llamadas("/photos")).toBe(1))

    await poll()
    await waitFor(() => expect(llamadas("/tok")).toBe(2))
    expect(llamadas("/timeline")).toBe(1)
    expect(llamadas("/photos")).toBe(1)
    expect(llamadas("/warranty")).toBe(1)

    await poll()
    await waitFor(() => expect(llamadas("/photos")).toBe(2))
    expect(llamadas("/timeline")).toBe(2)
    expect(llamadas("/warranty")).toBe(2)
  })

  it("con 404 en la carga inicial muestra 'Orden no encontrada'", async () => {
    ordenRespuestas = [{ status: 404, body: { error: "Orden no encontrada" } }]
    render(<SeguimientoContent token="tok" />)
    expect(await screen.findByText("Orden no encontrada")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Reintentar/ })).not.toBeInTheDocument()
  })

  it("con error de red en la carga inicial ofrece reintentar", async () => {
    ordenRespuestas = [{ status: 503 }, { status: 200, body: ordenBase }]
    render(<SeguimientoContent token="tok" />)
    expect(await screen.findByText("No pudimos cargar tu orden")).toBeInTheDocument()
    expect(screen.queryByText("Orden no encontrada")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Reintentar/ }))
    expect(await screen.findByText("ORD-0007")).toBeInTheDocument()
  })

  const mostrar = async (cambios: Record<string, unknown>) => {
    ordenRespuestas = [{ status: 200, body: { ...ordenBase, ...cambios } }]
    render(<SeguimientoContent token="tok" />)
    return within(await screen.findByRole("region", { name: "Resumen de tu orden" }))
  }

  const cot = (cambios: Record<string, unknown>) => ({
    id: "c1", numeroCotizacion: "P-1", estado: "RECHAZADA", fechaVencimiento: null, notas: null, subtotal: 100, iva: 0,
    total: 100, createdAt: "2026-12-01T12:00:00Z", publicToken: "x", firmaAprobacion: null, firmaMime: null,
    fechaAprobacion: null, fechaRechazo: "2026-12-02T12:00:00Z", items: [], ...cambios,
  })
  const aceptada = cot({
    id: "c2", numeroCotizacion: "P-2", estado: "ACEPTADA", createdAt: "2026-12-03T12:00:00Z",
    fechaRechazo: null, fechaAprobacion: "2026-12-04T12:00:00Z",
  })

  it("un presupuesto rechazado no se muestra si después se aceptó otro", async () => {
    await mostrar({ cotizaciones: [aceptada, cot({})] })
    expect(screen.queryByText("Presupuesto rechazado")).not.toBeInTheDocument()
  })

  it("tampoco si después se aprobó el presupuesto directo de la orden", async () => {
    await mostrar({ cotizaciones: [cot({})], presupuestoAprobadoPortal: true, presupuestoFechaAprobacion: "2026-12-05T12:00:00Z" })
    expect(screen.queryByText("Presupuesto rechazado")).not.toBeInTheDocument()
  })

  it("si el rechazo es posterior a lo aceptado, se sigue mostrando", async () => {
    await mostrar({ cotizaciones: [cot({ fechaRechazo: "2026-12-10T12:00:00Z", createdAt: "2026-12-09T12:00:00Z" }), aceptada] })
    expect(screen.getByText("Presupuesto rechazado")).toBeInTheDocument()
  })

  it("lista para retirar: la primera tarjeta dice qué hacer, cuánto debe y dónde", async () => {
    const resumen = await mostrar({
      estado: "REPARADO",
      moneda: "ARS",
      organizacion: { nombre: "Taller Centro", telefono: "11 5555-2222", direccion: "Sucursal Norte 22", whatsapp: "541155552222" },
      pago: { total: 60000, pagado: 20000, saldo: 40000, moneda: "ARS", alias: null, mediosPagoTexto: null, avisoPendiente: null, ultimoRechazo: null },
    })
    expect(resumen.getByRole("heading", { name: "Listo para retirar" })).toBeInTheDocument()
    expect(resumen.getByText(/40\.000/)).toBeInTheDocument()
    expect(resumen.getByText("Sucursal Norte 22")).toBeInTheDocument()
    expect(resumen.getByRole("link", { name: /Coordinar retiro/ })).toHaveAttribute("href", expect.stringContaining("https://wa.me/541155552222?text="))
    expect(resumen.getByRole("link", { name: /Pagar/ })).toHaveAttribute("href", "#pago")
  })

  it("con presupuesto pendiente: dice el monto en su moneda y lleva a aprobarlo", async () => {
    const resumen = await mostrar({ estado: "PRESUPUESTADO", presupuesto: 150, moneda: "USD" })
    expect(resumen.getByText(/150/).textContent).toMatch(/US|USD/)
    expect(resumen.getByRole("link", { name: /presupuesto/i })).toHaveAttribute("href", "#presupuesto")
    // El resumen y la aprobación van antes que el progreso.
    const aprobar = await screen.findByRole("button", { name: /Aprobar presupuesto/ })
    expect(aprobar.compareDocumentPosition(screen.getByText("Progreso")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("en reparación avisa que no tiene que hacer nada y no inventa una deuda", async () => {
    const resumen = await mostrar({})
    expect(resumen.getByText(/Por ahora, nada/)).toBeInTheDocument()
    expect(resumen.queryByText("Cuánto debés")).not.toBeInTheDocument()
  })

  it("sin un número al que se le pueda escribir no muestra WhatsApp", async () => {
    await mostrar({ organizacion: { nombre: "Taller Centro", telefono: "4444-1111", whatsapp: null } })
    expect(document.querySelector('a[href*="wa.me"]')).toBeNull()
    expect(screen.getByRole("link", { name: "4444-1111" })).toHaveAttribute("href", "tel:4444-1111")
  })
})

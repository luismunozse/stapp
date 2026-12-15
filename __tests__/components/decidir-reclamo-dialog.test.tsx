import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react"
import { DecidirReclamoDialog } from "@/components/garantias/decidir-reclamo-dialog"

const evidencia = (over: Record<string, unknown> = {}) => ({
  reclamo: { id: "r1", estado: "PENDIENTE", descripcion: "Se apagó", causa: "FALLA_REPUESTO", fecha: "2026-12-14T10:00:00Z" },
  garantia: { origen: "REPARACION", alcance: "MANO_OBRA", exclusiones: ["HUMEDAD"], diaVencimiento: "2027-01-10" },
  avisos: [{ texto: "La garantía cubre solo mano de obra", tono: "advertencia" }],
  fotosReclamo: [],
  ordenOriginal: { id: "ord-1", numero: "CEL010" },
  venta: null,
  ...over,
})

function mockFetch(ev: unknown) {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/garantias/reclamos/r1/evidencia") return new Response(JSON.stringify(ev), { status: 200 })
    if (url === "/api/garantias/reclamos/r1" && init?.method === "PUT")
      return new Response(JSON.stringify({ reclamo: {}, orden: { id: "o9", numeroOrden: 9, codigoOrden: "CEL009" } }), { status: 200 })
    if (url.startsWith("/api/ordenes/ord-1/fotos")) return new Response("[]", { status: 200 })
    if (url === "/api/ordenes/ord-1/danos")
      return new Response(JSON.stringify({ danos: [], sinDanos: true, diagrama: "celular", puedeAgregar: true }), { status: 200 })
    if (url === "/api/ordenes/ord-1/checklist") return new Response(JSON.stringify({ checklist: null, template: { id: "t" } }), { status: 200 })
    return new Response("{}", { status: 404 })
  })
  vi.stubGlobal("fetch", f)
  return f
}

const abrir = (accion: "aceptar" | "rechazar" = "aceptar") =>
  render(
    <DecidirReclamoDialog pendiente={{ reclamoId: "r1", accion, descripcion: "Se apagó" }} onClose={() => {}} />
  )

describe("DecidirReclamoDialog con evidencia", () => {
  beforeEach(() => vi.clearAllMocks())

  it("muestra los avisos y la cobertura", async () => {
    mockFetch(evidencia())
    abrir()
    expect(await screen.findByText("La garantía cubre solo mano de obra")).toBeInTheDocument()
    expect(screen.getByText("Solo mano de obra")).toBeInTheDocument()
    expect(screen.getByText("Humedad o líquidos")).toBeInTheDocument()
  })

  it("un reclamo viejo muestra la cobertura sin especificar", async () => {
    mockFetch(evidencia({
      reclamo: { id: "r1", estado: "PENDIENTE", descripcion: "x", causa: null, fecha: null },
      garantia: { origen: "REPARACION", alcance: null, exclusiones: [], diaVencimiento: "2027-01-10" },
      avisos: [],
    }))
    abrir()
    expect(await screen.findByText("Sin especificar")).toBeInTheDocument()
    expect(screen.getByText("Sin exclusiones")).toBeInTheDocument()
  })

  it("cambiar la causa la manda al aceptar", async () => {
    const f = mockFetch(evidencia())
    abrir()
    fireEvent.click(await screen.findByRole("radio", { name: /Mal uso/ }))
    // El aviso se recalcula con la causa nueva.
    expect(screen.getByText("La causa indicada es mal uso")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Aceptar y crear re-ingreso" }))
    await waitFor(() => {
      const put = f.mock.calls.find(([, init]) => init?.method === "PUT")
      expect(JSON.parse(put![1]!.body as string)).toEqual({ accion: "aceptar", causa: "MAL_USO" })
    })
  })

  it("sin tocar la causa, el PUT no la manda", async () => {
    const f = mockFetch(evidencia())
    abrir()
    await screen.findByText("La garantía cubre solo mano de obra")
    fireEvent.click(screen.getByRole("button", { name: "Aceptar y crear re-ingreso" }))
    await waitFor(() => {
      const put = f.mock.calls.find(([, init]) => init?.method === "PUT")
      expect(JSON.parse(put![1]!.body as string)).toEqual({ accion: "aceptar" })
    })
  })

  it("las tarjetas de evidencia van en solo lectura", async () => {
    mockFetch(evidencia())
    abrir()
    fireEvent.click(await screen.findByRole("tab", { name: "Daños" }))
    expect(await screen.findByText("Sin daños visibles al ingreso")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Agregar daño/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("tab", { name: "Checklist" }))
    expect(await screen.findByText(/No se completó el checklist/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Crear checklist/ })).not.toBeInTheDocument()
  })

  it("un reclamo de venta muestra la venta", async () => {
    mockFetch(evidencia({
      garantia: { origen: "VENTA", alcance: null, exclusiones: [], diaVencimiento: "2027-01-10" },
      ordenOriginal: null,
      venta: { id: "v1", numero: 12, fecha: "2026-12-01T12:00:00Z", producto: "Auriculares BT", serie: "SN-1" },
    }))
    abrir()
    const venta = await screen.findByRole("region", { name: "Venta" })
    expect(within(venta).getByText("Auriculares BT")).toBeInTheDocument()
    expect(within(venta).getByText("SN-1")).toBeInTheDocument()
    // Una garantía de venta cubre el producto vendido: no "Sin especificar".
    expect(screen.getByText("El producto vendido")).toBeInTheDocument()
    expect(screen.queryByText("Sin especificar")).not.toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "Daños" })).not.toBeInTheDocument()
  })

  it("pasar de aceptar a rechazar el mismo reclamo sin cerrar no deja la evidencia cargando", async () => {
    const f = mockFetch(evidencia())
    const { rerender } = render(
      <DecidirReclamoDialog pendiente={{ reclamoId: "r1", accion: "aceptar", descripcion: "Se apagó" }} onClose={() => {}} />
    )
    await screen.findByText("La garantía cubre solo mano de obra")
    rerender(
      <DecidirReclamoDialog pendiente={{ reclamoId: "r1", accion: "rechazar", descripcion: "Se apagó" }} onClose={() => {}} />
    )
    expect(await screen.findByLabelText("Motivo del rechazo")).toBeInTheDocument()
    expect(screen.queryByText("Cargando la evidencia…")).not.toBeInTheDocument()
    expect(screen.getByText("La garantía cubre solo mano de obra")).toBeInTheDocument()
    expect(f.mock.calls.filter(([u]) => u === "/api/garantias/reclamos/r1/evidencia")).toHaveLength(1)
  })

  it("si la evidencia no carga, igual se puede decidir", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Response(JSON.stringify({ reclamo: {}, orden: null }), { status: 200 })
        : new Response("{}", { status: 500 })
    ))
    abrir()
    expect(await screen.findByText(/No pudimos cargar la evidencia/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Aceptar y crear re-ingreso" })).toBeEnabled()
  })
})

import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

import { GarantiasCostos } from "@/components/garantias/garantias-costos"
import { ReclamoProveedorDialog } from "@/components/garantias/reclamo-proveedor-dialog"
import { resumirCostos, type CostoReclamo, type RespuestaCostos } from "@/lib/garantias/costos"

const RECLAMO: CostoReclamo = {
  id: "r1", fecha: "2026-12-10T12:00:00Z", estado: "RESUELTO", origen: "REPARACION", causa: "MISMA_FALLA", tipoResolucion: "REINGRESO",
  descripcion: "No carga", equipo: "Equipo de prueba", ordenId: "o1", ordenNumero: "CEL010", ventaId: null, ventaNumero: null,
  reingresoId: "o9", reingresoNumero: "CEL099", tecnicoId: "t1", tecnico: "Ana", repuestos: 80, manoObra: 100, manoObraEstimada: true,
  cobrado: 0, costo: 180, sinDatos: false, proveedores: [],
}
const costos = (reclamos: CostoReclamo[], pendientes: RespuestaCostos["pendientes"] = []): RespuestaCostos => ({
  periodo: { id: "mes", etiqueta: "Este mes", desde: "2026-12-01", hasta: "2026-12-22" },
  resumen: resumirCostos(reclamos, 1800),
  reclamos,
  pendientes,
})
const montarCostos = (body: unknown, status = 200) => {
  const f = vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal("fetch", f)
  render(
    <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
      <GarantiasCostos sucursal="todas" />
    </SWRConfig>
  )
  return f
}

beforeEach(() => vi.clearAllMocks())

describe("GarantiasCostos", () => {
  it("muestra las cifras, lo estimado y los links al reclamo", async () => {
    const f = montarCostos(costos([RECLAMO]))
    expect(await screen.findByText("Costo neto")).toBeInTheDocument()
    expect(f.mock.calls[0][0]).toBe("/api/garantias/costos?periodo=mes&sucursal=todas")
    expect(screen.getByText("10%")).toBeInTheDocument()
    expect(screen.getByText(/Incluye .*100.* estimado/)).toBeInTheDocument()
    expect(screen.getByText(/Mano de obra .*\(estimada\)/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Orden CEL010" })).toHaveAttribute("href", "/ordenes/o1")
    expect(screen.getByRole("link", { name: "Re-ingreso CEL099" })).toHaveAttribute("href", "/ordenes/o9")
  })

  it("avisa los reclamos sin costo cargado", async () => {
    montarCostos(costos([{ ...RECLAMO, sinDatos: true, costo: 0 }]))
    expect(await screen.findByText("Hay 1 reclamo sin costo cargado: cuenta como cero.")).toBeInTheDocument()
  })

  it("sin reclamos en el período igual muestra lo que espera respuesta", async () => {
    montarCostos(
      costos([], [{ id: "x", reclamoId: "r0", proveedor: "Repuestos SA", descripcion: "Pantalla", estado: "ENVIADO", reclamado: 40, fechaEnvio: null, creado: "", ordenId: null, ordenNumero: null, ventaId: "v1", ventaNumero: "12", dias: 19 }])
    )
    expect(await screen.findByText("No aceptaste reclamos en este período")).toBeInTheDocument()
    expect(screen.getByText(/Hace 19 días/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Venta #12" })).toHaveAttribute("href", "/ventas/v1")
  })

  it("si falla no muestra ceros", async () => {
    montarCostos({}, 500)
    expect(await screen.findByText("No pudimos calcular los costos")).toBeInTheDocument()
    expect(screen.queryByText("Costo neto")).not.toBeInTheDocument()
  })
})

describe("ReclamoProveedorDialog", () => {
  const RESPUESTA = {
    reclamos: [],
    sugerencias: [{ clave: "rep-1", descripcion: "Pantalla", inventarioId: "inv-1", serieId: null, proveedorId: "prov-1", costo: 400 }],
    proveedores: [{ id: "prov-1", nombre: "Repuestos SA" }],
  }

  it("elegir la pieza trae proveedor y costo; reemplazado sugiere el monto; un doble clic manda uno", async () => {
    const f = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST" ? new Response(JSON.stringify({ id: "p1" }), { status: 201 }) : new Response(JSON.stringify(RESPUESTA), { status: 200 })
    )
    vi.stubGlobal("fetch", f)
    const onGuardado = vi.fn()
    render(<ReclamoProveedorDialog reclamoId="r1" onClose={() => {}} onGuardado={onGuardado} />)
    const guardar = await screen.findByRole("button", { name: "Guardar" })
    expect(guardar).toBeDisabled()
    fireEvent.change(screen.getByLabelText("¿Qué le reclamás?"), { target: { value: "rep-1" } })
    expect(screen.getByLabelText("Proveedor")).toHaveValue("prov-1")
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "REEMPLAZADO" } })
    fireEvent.click(guardar)
    fireEvent.click(guardar)
    await waitFor(() => expect(onGuardado).toHaveBeenCalledTimes(1))
    const posts = f.mock.calls.filter(([, i]) => i?.method === "POST")
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0][1]!.body as string)).toMatchObject({
      proveedorId: "prov-1", descripcion: "Pantalla", inventarioId: "inv-1", estado: "REEMPLAZADO", montoReclamado: 400, montoRecuperado: 400,
      clave: expect.any(String),
    })
  })
})

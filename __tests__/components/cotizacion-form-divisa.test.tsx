/** Multimoneda S7 en el formulario de presupuestos: qué se ve y qué viaja al servidor. */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { CotizacionForm } from "@/components/cotizaciones/cotizacion-form"
import { ItemRow } from "@/components/cotizaciones/item-row"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }),
  useTerminologia: () => (key: string) => key,
}))
const moneda = vi.hoisted(() => ({ habilitada: true, valor: 1700 as number | null }))
vi.mock("@/hooks/use-moneda", () => ({
  useMoneda: () => ({
    config: { habilitada: moneda.habilitada, monedaExtranjera: "USD", monedaLocal: "ARS", redondeoConversion: 0, fuente: "BLUE" },
    tipoCambio: moneda.valor ? { disponible: true, valor: moneda.valor, fuente: "BLUE" } : { disponible: false },
  }),
}))

const lineaUsd = {
  id: "it-1", descripcion: "Pantalla", cantidad: 1, precioUnitario: 16990, inventarioId: "inv-1",
  monedaOrigen: "USD" as const, precioOrigen: 10, tipoCambio: 1700,
}
const lineaLocal = { id: "it-2", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 5000 }

function abrir(items: any[]) {
  render(
    <ModalProvider>
      <CotizacionForm ordenId="o-1" initialData={{ id: "cot-1", items }} onClose={vi.fn()} onSuccess={vi.fn()} />
    </ModalProvider>
  )
}
async function guardar() {
  fireEvent.click(screen.getByRole("button", { name: /Actualizar presupuesto/ }))
  let body: any
  await waitFor(() => {
    const put = (fetch as any).mock.calls.find(([, o]: [string, RequestInit]) => o?.method === "PUT")
    expect(put).toBeDefined()
    body = JSON.parse(put[1].body)
  })
  return body
}

beforeEach(() => {
  moneda.habilitada = true
  moneda.valor = 1900
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) } as Response)))
})

describe("CotizacionForm con líneas en divisa", () => {
  it("edita el precio en USD y convierte con la cotización del presupuesto, no la de hoy", async () => {
    abrir([lineaUsd])
    expect(screen.getAllByText("$16990").length).toBeGreaterThan(0)
    const precio = screen.getByLabelText("Precio en USD")
    expect(precio).toHaveValue("10")
    fireEvent.change(precio, { target: { value: "12" } })
    expect(screen.getAllByText("$20400").length).toBeGreaterThan(0)
    expect(screen.getAllByText(/cotización del presupuesto \$1700/).length).toBeGreaterThan(0)
    const body = await guardar()
    expect(body.items[0]).toMatchObject({ moneda: "USD", precioOrigen: 12, precioUnitario: 20400 })
    expect(body.items[0]).not.toHaveProperty("guardada")
    expect(body).not.toHaveProperty("tipoCambio")
  })

  it("habilitada: no muestra el campo libre de tipo de cambio y deja pasar una línea manual a USD", async () => {
    abrir([lineaLocal])
    expect(screen.queryByText(/Tipo cambio USD/)).not.toBeInTheDocument()
    fireEvent.click(screen.getAllByRole("button", { name: "USD" })[0])
    fireEvent.change(screen.getByLabelText("Precio en USD"), { target: { value: "3" } })
    expect((await guardar()).items[0]).toMatchObject({ moneda: "USD", precioOrigen: 3, precioUnitario: 5700 })
  })

  it("apagada: el formulario y el pedido quedan como siempre", async () => {
    moneda.habilitada = false
    abrir([lineaLocal])
    expect(screen.getByText(/Tipo cambio USD/)).toBeInTheDocument()
    expect(screen.queryByRole("group", { name: "Moneda del precio" })).not.toBeInTheDocument()
    const body = await guardar()
    expect(body.items[0]).not.toHaveProperty("moneda")
    expect(body.items[0]).not.toHaveProperty("precioOrigen")
  })

  it("sin cotización avisa y no guarda sin la línea", async () => {
    moneda.valor = null
    abrir([lineaLocal, { descripcion: "Importado", cantidad: 1, precioUnitario: 0, moneda: "USD", precioOrigen: 5 }])
    expect(screen.getAllByRole("link", { name: "Ir a Configuración" })[0]).toHaveAttribute("href", "/configuracion?tab=moneda")
    fireEvent.click(screen.getByRole("button", { name: /Actualizar presupuesto/ }))
    expect(await screen.findByText(/No se puede convertir "Importado"/)).toBeInTheDocument()
    expect((fetch as any).mock.calls.some(([, o]: [string, RequestInit]) => o?.method === "PUT")).toBe(false)
  })
})

describe("ItemRow: buscador con productos en divisa", () => {
  const buscar = async (cotizacion: any, onUpdate = vi.fn()) => {
    vi.stubGlobal("fetch", vi.fn(async (url: any) =>
      new Response(JSON.stringify(String(url).includes("/api/inventario")
        ? [{ id: "inv-1", nombre: "Pantalla OLED", stock: 5, stockReservado: 0, precioVenta: 10, precioCompra: 6, moneda: "USD" }]
        : { servicios: [] }), { status: 200 })))
    render(
      <ModalProvider>
        <ItemRow item={{ descripcion: "", cantidad: 1, precioUnitario: 0 }} index={0} onUpdate={onUpdate} onRemove={vi.fn()} mostrarCostos cotizacion={cotizacion} />
      </ModalProvider>
    )
    fireEvent.click(screen.getAllByTitle(/^Buscar/i)[0])
    fireEvent.change(screen.getAllByPlaceholderText(/^Buscar/i)[0], { target: { value: "pant" } })
    const opcion = (await screen.findAllByText("Pantalla OLED", {}, { timeout: 3000 }))[0].closest("button")!
    return { opcion, onUpdate }
  }

  it("elegirlo carga la moneda, el precio de origen y el costo convertido", async () => {
    const { opcion, onUpdate } = await buscar({ habilitada: true, monedaExtranjera: "USD", tipoCambio: 1700, deLaOrden: false, unidad: 0 })
    fireEvent.click(opcion)
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(0, "inventarioId", "inv-1"))
    expect(onUpdate).toHaveBeenCalledWith(0, "moneda", "USD")
    expect(onUpdate).toHaveBeenCalledWith(0, "precioOrigen", 10)
    expect(onUpdate).toHaveBeenCalledWith(0, "costoUnitario", 10200)
    expect(onUpdate).not.toHaveBeenCalledWith(0, "precioUnitario", 10)
  })

  it("con la función apagada se ve deshabilitado y con el motivo", async () => {
    const { opcion } = await buscar({ habilitada: false, monedaExtranjera: "USD", tipoCambio: null, deLaOrden: false, unidad: 0 })
    expect(opcion).toBeDisabled()
    expect(opcion).toHaveTextContent(/deshabilitada/)
  })
})

/** El presupuesto guarda la plata como se escribe, no descarta ítems a medias y pregunta antes de cerrarse. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
  useTerminologia: () => (k: string) => k,
}))
vi.mock("@/components/vehiculos/vehiculo-selector", () => ({ VehiculoSelector: () => null }))
vi.mock("@/components/cotizaciones/checklist-picker", () => ({ ChecklistPicker: () => null }))

import { CotizacionForm } from "@/components/cotizaciones/cotizacion-form"
import { hayCambiosSinGuardar } from "@/lib/cambios-sin-guardar"

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({}) }) as Response)
beforeEach(() => {
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const item = { id: "i1", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 1000 }
const onClose = vi.fn()

function abrir(items: any[] = [item], extra: Record<string, unknown> = {}) {
  onClose.mockClear()
  render(
    <ModalProvider>
      <CotizacionForm ordenId="o-1" initialData={{ id: "cot-1", items, ...extra }} onClose={onClose} onSuccess={vi.fn()} mostrarCostos />
    </ModalProvider>
  )
}
const apretarGuardar = () => fireEvent.click(screen.getByRole("button", { name: /Actualizar presupuesto/ }))
const put = () => fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")
async function guardar() {
  apretarGuardar()
  await waitFor(() => expect(put()).toBeTruthy())
  return JSON.parse(String(put()![1]!.body))
}
const escribir = (campo: HTMLElement, value: string) => fireEvent.change(campo, { target: { value } })

describe("montos con punto de miles", () => {
  it("descuento fijo, dólar y costo: 15.000 son quince mil", async () => {
    abrir([item], { descuentoGlobalTipo: "fijo", descuentoGlobalValor: 100 })
    escribir(screen.getByLabelText("Descuento global"), "15.000")
    escribir(screen.getByLabelText(/Tipo cambio USD/), "1.250,50")
    escribir(screen.getAllByLabelText(/Costo unitario/)[0], "15.000")
    const body = await guardar()
    expect(body.descuentoGlobalValor).toBe(15000)
    expect(body.tipoCambio).toBe(1250.5)
    expect(body.items[0].costoUnitario).toBe(15000)
  })

  it("en porcentaje, 10,5 es diez y medio", async () => {
    abrir()
    escribir(screen.getByLabelText("Descuento global"), "10,5")
    expect((await guardar()).descuentoGlobalValor).toBe(10.5)
  })

  it("anticipo fijo: 15.000 son quince mil", async () => {
    onClose.mockClear()
    render(
      <ModalProvider>
        <CotizacionForm
          tipo="PRESUPUESTO"
          initialData={{
            id: "cot-1", items: [item], clienteId: "cli-1",
            equipo: {
              dispositivo: "A10", tipoDispositivoId: "t1", tipoDispositivo: "CELULAR", marca: "Samsung", modelo: "A10", problemaReportado: "No carga",
              condiciones: { diagnostico: null, plazoEstimadoDias: null, anticipoTipo: "fijo", anticipoValor: 100, garantiaDias: 30, garantiaAlcance: "AMBOS", politicaAbandonoDias: null },
            },
          }}
          onClose={onClose}
          onSuccess={vi.fn()}
        />
      </ModalProvider>
    )
    escribir(screen.getByLabelText("Anticipo"), "15.000")
    expect((await guardar()).equipo.condiciones.anticipoValor).toBe(15000)
  })
})

describe("ítems a medias", () => {
  const vacio = { descripcion: "", cantidad: 1, precioUnitario: 0 }

  it("no guarda: marca qué falta en la fila y lleva el foco ahí", async () => {
    abrir([item, { descripcion: "Pantalla", cantidad: 1, precioUnitario: 0 }, { descripcion: "", cantidad: 0, precioUnitario: 500 }])
    apretarGuardar()
    const avisos = await screen.findAllByRole("alert")
    expect(avisos.map((a) => a.textContent)).toEqual([
      expect.stringMatching(/Falta el precio/),
      expect.stringMatching(/Falta la descripción y la cantidad/),
    ])
    expect(put()).toBeUndefined()
    const fila = screen.getAllByTestId("item-presupuesto")[1]
    await waitFor(() => expect(document.activeElement).toHaveAttribute("aria-invalid", "true"))
    expect(fila).toContainElement(document.activeElement as HTMLElement)

    // Al completarlo se va la marca.
    escribir(document.activeElement as HTMLElement, "2.500")
    expect(within(fila).queryByRole("alert")).not.toBeInTheDocument()
  })

  it("las filas vacías no molestan ni viajan", async () => {
    abrir([item, vacio])
    const body = await guardar()
    expect(body.items).toHaveLength(1)
  })

  it("si están todas vacías pide un ítem", async () => {
    abrir([vacio])
    apretarGuardar()
    expect(await screen.findByText(/Agregá al menos un ítem/)).toBeInTheDocument()
    expect(put()).toBeUndefined()
  })
})

describe("cerrar con cambios sin guardar", () => {
  it("sin tocar nada se cierra derecho", () => {
    abrir()
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("con cambios pregunta, y solo cierra si se confirma", async () => {
    abrir()
    escribir(screen.getByLabelText("Descuento global"), "5")
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }))
    fireEvent.click(await screen.findByRole("button", { name: "Seguir editando" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Seguir editando" })).not.toBeInTheDocument())
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    fireEvent.click(await screen.findByRole("button", { name: "Cerrar sin guardar" }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it("irse por el menú también avisa mientras haya cambios, y deja de avisar al cerrarse", () => {
    abrir()
    expect(hayCambiosSinGuardar()).toBe(false)

    escribir(screen.getByLabelText("Descuento global"), "5")
    expect(hayCambiosSinGuardar()).toBe(true)

    cleanup()
    expect(hayCambiosSinGuardar()).toBe(false)
  })
})

import { describe, it, expect, vi, beforeEach } from "vitest"
import { useState } from "react"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { PrecioVentaRepuesto } from "@/components/ordenes/precio-venta-repuesto"
import { OrdenRepuestosTab } from "@/components/ordenes/orden-repuestos-tab"

function Prueba({ costo }: { costo: number | null }) {
  const [venta, setVenta] = useState<number | null>(null)
  return <PrecioVentaRepuesto id="p" venta={venta} onVentaChange={(monto) => setVenta(monto)} costo={costo} />
}
const venta = () => screen.getByLabelText("Precio de venta")
const ganancia = () => screen.getByLabelText("Ganancia sobre el costo (%)")

describe("PrecioVentaRepuesto", () => {
  it("el porcentaje calcula el precio y el precio calcula el porcentaje", () => {
    render(<Prueba costo={1000} />)
    fireEvent.change(ganancia(), { target: { value: "50" } })
    expect(venta()).toHaveValue("1.500")
    fireEvent.change(venta(), { target: { value: "1200" } })
    expect(ganancia()).toHaveValue(20)
  })

  it("si se eligió el porcentaje, el precio sigue al costo", () => {
    const { rerender } = render(<Prueba costo={1000} />)
    fireEvent.change(ganancia(), { target: { value: "50" } })
    rerender(<Prueba costo={2000} />)
    expect(venta()).toHaveValue("3.000")
  })

  it.each([null, 0])("sin costo (%s) no ofrece el porcentaje", (costo) => {
    render(<Prueba costo={costo} />)
    expect(screen.queryByLabelText("Ganancia sobre el costo (%)")).not.toBeInTheDocument()
  })
})

describe("OrdenRepuestosTab: cambiar el precio de una línea", () => {
  const linea = { id: "r1", nombre: "Filtro", cantidad: 1, precioUnitario: 100, precioVentaUnitario: 150 }
  const montar = (props = {}) =>
    render(
      <ModalProvider>
        <OrdenRepuestosTab ordenId="o1" repuestos={[linea]} onRepuestosChanged={vi.fn()} mostrarCostos puedeCambiarPrecio {...props} />
      </ModalProvider>
    )
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }) as any
  })

  it("manda el precio calculado con el porcentaje", async () => {
    montar()
    fireEvent.click(screen.getByRole("button", { name: "Cambiar precio de venta" }))
    expect(ganancia()).toHaveValue(50)
    fireEvent.change(ganancia(), { target: { value: "80" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar precio" }))
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/ordenes/o1/repuestos?repuestoId=r1",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ precioVentaUnitario: 180 }) })
      )
    )
  })

  it("quien no es administrador no tiene el botón de cambiar el precio", () => {
    montar({ mostrarCostos: false, puedeCambiarPrecio: false })
    expect(screen.getByText("Filtro")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cambiar precio de venta" })).not.toBeInTheDocument()
  })

  it("quien no es administrador ve el precio del inventario sin poder cambiarlo", async () => {
    const inv = { id: "i1", codigo: "F1", nombre: "Bujía", stock: 5, stockReservado: 0, precioCompra: null, precioVenta: 130 }
    global.fetch = vi.fn((url: string) =>
      Promise.resolve({ ok: true, json: async () => (url.includes("/api/inventario") ? { data: [inv] } : {}) })
    ) as any
    montar({ repuestos: [], mostrarCostos: false, puedeCambiarPrecio: false })
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }))
    fireEvent.focus(screen.getByRole("combobox"))
    fireEvent.click(await screen.findByText("Bujía"))
    expect(venta()).toHaveValue("130")
    expect(venta()).toBeDisabled()
    expect(screen.getByText("Solo un administrador puede cambiarlo")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Manual" }))
    expect(venta()).toBeEnabled()
  })

  it("con la orden cerrada no se puede", () => {
    montar({ ordenEstado: "ENTREGADO" })
    expect(screen.queryByRole("button", { name: "Cambiar precio de venta" })).not.toBeInTheDocument()
  })

  it("producto del inventario: manda el precio solo si se cambió", async () => {
    const inv = { id: "i1", codigo: "F1", nombre: "Bujía", stock: 5, stockReservado: 0, precioCompra: 100, precioVenta: 130 }
    global.fetch = vi.fn((url: string) =>
      Promise.resolve({ ok: true, json: async () => (url.includes("/api/inventario") ? { data: [inv] } : {}) })
    ) as any
    montar({ repuestos: [] })
    const agregar = () => fireEvent.click(screen.getByRole("button", { name: "Agregar" }))
    const enviados = () =>
      vi.mocked(global.fetch).mock.calls.filter(([, o]) => o?.method === "POST").map(([, o]) => JSON.parse(o!.body as string))
    agregar()
    for (const pct of [null, "50"]) {
      fireEvent.focus(screen.getByRole("combobox"))
      fireEvent.click(await screen.findByText("Bujía"))
      expect(venta()).toHaveValue("130")
      if (pct) fireEvent.change(ganancia(), { target: { value: pct } })
      const antes = enviados().length
      agregar()
      await waitFor(() => expect(enviados()).toHaveLength(antes + 1))
      await waitFor(() => expect(screen.queryByLabelText("Precio de venta")).not.toBeInTheDocument())
    }
    expect(enviados()[0]).not.toHaveProperty("precioVentaUnitario")
    expect(enviados()[1]).toHaveProperty("precioVentaUnitario", 150)
  })
})

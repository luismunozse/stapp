import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const ctx = vi.hoisted(() => ({ rubro: "automotor" as string | null }))
vi.mock("@/contexts/currency-context", () => ({ useCurrency: () => ctx }))
vi.mock("@/components/cotizaciones/cliente-selector", () => ({ ClienteSelector: () => null }))

import { VehiculoForm } from "../vehiculo-form"
import { VehiculoSelector } from "../vehiculo-selector"

const vehiculo = { id: "v1", patente: "AB123CD", clienteId: "c1", cliente: { id: "c1", nombre: "Ana" }, tipo: "AUTO", marca: "Ford", modelo: "Fiesta", anio: "2015", kilometraje: 1000, combustible: null, chasis: null, notas: null, createdAt: "" }
const fetchMock = vi.fn()

beforeEach(() => {
  ctx.rubro = "automotor"
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ data: [vehiculo] }) })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe("VehiculoSelector", () => {
  it("no aparece fuera del rubro automotor", () => {
    ctx.rubro = "electronica"
    const { container } = render(<VehiculoSelector onSelect={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it("al enfocar ofrece los vehículos del cliente y devuelve el elegido", async () => {
    const onSelect = vi.fn()
    render(<VehiculoSelector clienteId="c1" onSelect={onSelect} />)
    fireEvent.focus(screen.getByLabelText("Vehículo ya cargado"))
    fireEvent.click(await screen.findByRole("button", { name: /Ford Fiesta/ }))
    expect(fetchMock.mock.calls[0][0]).toContain("clienteId=c1")
    expect(onSelect).toHaveBeenCalledWith(vehiculo)
  })

  it("busca por lo escrito", async () => {
    render(<VehiculoSelector onSelect={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Vehículo ya cargado"), { target: { value: "ab 123" } })
    await screen.findByRole("button", { name: /AB123CD/ })
    expect(fetchMock.mock.calls[0][0]).toContain("search=ab%20123")
  })
})

describe("VehiculoForm", () => {
  it("no envía una patente inválida", () => {
    render(<VehiculoForm open onClose={vi.fn()} onSuccess={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Patente *"), { target: { value: "s/n" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    expect(screen.getByRole("alert")).toHaveTextContent("Revisá la patente")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("al editar manda los datos y muestra el error del servidor", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "Ya tenés un vehículo con la patente AB123CD" }) })
    render(<VehiculoForm open vehiculo={vehiculo} onClose={vi.fn()} onSuccess={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Kilometraje"), { target: { value: "85.000" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Ya tenés"))
    const [url, init] = fetchMock.mock.calls[0]
    expect([url, init.method]).toEqual(["/api/vehiculos/v1", "PUT"])
    expect(JSON.parse(init.body)).toMatchObject({ patente: "AB123CD", kilometraje: 85000, clienteId: "c1" })
  })
})

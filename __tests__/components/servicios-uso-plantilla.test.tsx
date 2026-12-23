/**
 * Pantalla de servicios: uso por servicio (órdenes y último uso), orden por
 * "más usados" y alta en bloque desde la plantilla del rubro.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react"
import { ServiciosClient } from "@/components/servicios/servicios-client"

Element.prototype.hasPointerCapture = () => false
Element.prototype.scrollIntoView = () => {}
const abrir = (selector: HTMLElement) => fireEvent.keyDown(selector, { key: "ArrowDown" })

vi.mock("@/hooks/use-moneda", () => ({
  useMoneda: () => ({ config: { monedaLocal: "ARS", monedaExtranjera: "USD", habilitada: false, redondeoConversion: 0 }, tipoCambio: null }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `ARS ${n}` }),
}))
const alertMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn(), alert: alertMock }) }))

const servicio = (id: string, nombre: string, uso?: { ordenes: number; ultimoUso: string | null }) => ({
  id, codigo: id, nombre, descripcion: null, categoria: null, precio: 100,
  duracionEstimadaMin: null, activo: true, moneda: null, ...(uso ? { uso } : {}),
})

describe("ServiciosClient: uso y plantilla", () => {
  let respuestaLista: { servicios: unknown[]; usoDisponible?: boolean }
  let enviados: { url: string; body: any }[]

  beforeEach(() => {
    vi.clearAllMocks()
    enviados = []
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        const href = String(url)
        if (init?.method === "POST") {
          enviados.push({ url: href, body: JSON.parse(String(init.body)) })
          return Promise.resolve({ ok: true, json: async () => ({ creados: 2, omitidos: 0 }) } as Response)
        }
        if (href.startsWith("/api/servicios/plantilla")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              rubro: { id: "relojeria", nombre: "Relojería y joyería" },
              sugeridos: [
                { nombre: "Cambio de pila", categoria: "Relojes", duracionEstimadaMin: 10, yaCargado: false },
                { nombre: "Pulido", categoria: "Relojes", duracionEstimadaMin: 60, yaCargado: true },
                { nombre: "Cambio de malla", categoria: "Relojes", duracionEstimadaMin: 15, yaCargado: false },
              ],
            }),
          } as Response)
        }
        return Promise.resolve({ ok: true, json: async () => respuestaLista } as Response)
      })
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  it("muestra el uso de cada servicio y ordena por más usados", async () => {
    respuestaLista = {
      usoDisponible: true,
      servicios: [
        servicio("a", "Alineación", { ordenes: 0, ultimoUso: null }),
        servicio("b", "Balanceo", { ordenes: 1, ultimoUso: "2026-12-01T12:00:00Z" }),
        servicio("c", "Cambio de aceite", { ordenes: 12, ultimoUso: "2026-12-10T12:00:00Z" }),
      ],
    }
    render(<ServiciosClient />)
    expect(await screen.findByText("Todavía no se usó en órdenes")).toBeInTheDocument()
    expect(screen.getByText(/^Usado en 1 orden · último/)).toBeInTheDocument()
    expect(screen.getByText(/^Usado en 12 órdenes · último/)).toBeInTheDocument()

    const nombres = () => screen.getAllByText(/^(Alineación|Balanceo|Cambio de aceite)$/).map((n) => n.firstChild?.textContent)
    expect(nombres()).toEqual(["Alineación", "Balanceo", "Cambio de aceite"])

    abrir(screen.getByRole("combobox", { name: "Ordenar" }))
    fireEvent.click(await screen.findByRole("option", { name: "Más usados" }))
    await waitFor(() => expect(nombres()).toEqual(["Cambio de aceite", "Balanceo", "Alineación"]))
  })

  it("sin datos de uso no muestra el orden ni la línea de uso", async () => {
    respuestaLista = { usoDisponible: false, servicios: [servicio("a", "Alineación")] }
    render(<ServiciosClient />)
    await screen.findByText("Alineación")
    expect(screen.queryByRole("combobox", { name: "Ordenar" })).not.toBeInTheDocument()
    expect(screen.queryByText(/Usado en|Todavía no se usó/)).not.toBeInTheDocument()
  })

  it("la lista vacía ofrece la plantilla, y se crean solo los elegidos con su precio", async () => {
    respuestaLista = { servicios: [] }
    render(<ServiciosClient />)
    fireEvent.click(await screen.findByRole("button", { name: /Empezar con la plantilla de tu rubro/ }))

    const dialogo = await screen.findByRole("dialog")
    await within(dialogo).findByText("Cambio de pila")
    expect(within(dialogo).getByText("Ya cargado")).toBeInTheDocument()
    expect(within(dialogo).getByRole("checkbox", { name: "Elegir Pulido" })).toBeDisabled()

    const crear = () => within(dialogo).getByRole("button", { name: /^Crear/ })
    expect(crear()).toBeDisabled()

    // Elegir sin precio no deja crear; escribir el precio elige el servicio.
    fireEvent.click(within(dialogo).getByRole("checkbox", { name: "Elegir Cambio de malla" }))
    expect(within(dialogo).getByText(/Falta el precio de 1 servicio elegido/)).toBeInTheDocument()
    expect(crear()).toBeDisabled()
    fireEvent.change(within(dialogo).getByLabelText("Precio de Cambio de malla"), { target: { value: "8000" } })
    fireEvent.change(within(dialogo).getByLabelText("Precio de Cambio de pila"), { target: { value: "3500,5" } })
    expect(crear()).toHaveTextContent("Crear 2 servicios")

    fireEvent.click(crear())
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0].url).toBe("/api/servicios/plantilla")
    expect(enviados[0].body.items).toEqual([
      { nombre: "Cambio de pila", categoria: "Relojes", duracionEstimadaMin: 10, precio: 3500.5 },
      { nombre: "Cambio de malla", categoria: "Relojes", duracionEstimadaMin: 15, precio: 8000 },
    ])
    await waitFor(() => expect(alertMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Servicios creados" })))
  })

  it("el punto de miles en el precio de la plantilla no lo achica mil veces", async () => {
    respuestaLista = { servicios: [] }
    render(<ServiciosClient />)
    fireEvent.click(await screen.findByRole("button", { name: /Empezar con la plantilla de tu rubro/ }))
    const dialogo = await screen.findByRole("dialog")
    fireEvent.change(await within(dialogo).findByLabelText("Precio de Cambio de pila"), { target: { value: "12.000" } })
    fireEvent.change(within(dialogo).getByLabelText("Precio de Cambio de malla"), { target: { value: "1.500,50" } })
    fireEvent.click(within(dialogo).getByRole("button", { name: /^Crear/ }))

    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0].body.items.map((i: { precio: number }) => i.precio)).toEqual([12000, 1500.5])
  })
})

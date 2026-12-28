// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const alertMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock("@/hooks/use-moneda", () => ({
  useMoneda: () => ({ config: null, tipoCambio: null, itemsEnDivisa: null, isLoading: false, mutate: vi.fn() }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, rubro: null }),
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn(), alert: alertMock }) }))

import { ServiciosClient } from "@/components/servicios/servicios-client"

const respuesta = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status })

describe("Servicios: precio y error de carga", () => {
  beforeEach(() => alertMock.mockClear())
  afterEach(() => vi.unstubAllGlobals())

  async function crear(precio: string) {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
      Promise.resolve(respuesta(init?.method === "POST" ? { id: "s1" } : { servicios: [] }))
    )
    vi.stubGlobal("fetch", fetchMock)
    render(<ServiciosClient />)
    fireEvent.click(await screen.findByRole("button", { name: "Nuevo servicio" }))
    fireEvent.change(await screen.findByLabelText("Nombre"), { target: { value: "Cambio de pantalla" } })
    fireEvent.change(screen.getByLabelText("Precio"), { target: { value: precio } })
    fireEvent.click(screen.getByRole("button", { name: "Crear servicio" }))
    return () => fetchMock.mock.calls.find(([, init]) => init?.method === "POST")
  }

  it("15.000 es quince mil", async () => {
    const post = await crear("15.000")
    await waitFor(() => expect(post()).toBeTruthy())
    expect(JSON.parse(String(post()![1]!.body)).precio).toBe(15000)
  })

  it("un precio que no se entiende no se guarda como 0", async () => {
    const post = await crear("1.2.3")
    await waitFor(() => expect(alertMock).toHaveBeenCalled())
    expect(alertMock.mock.calls[0][0].description).toMatch(/precio/)
    expect(post()).toBeUndefined()
  })

  it("si la lista no carga no dice que no hay servicios", async () => {
    let falla = true
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(falla ? respuesta({ error: "x" }, 500) : respuesta({ servicios: [] }))))
    render(<ServiciosClient />)

    expect(await screen.findByText("No pudimos cargar los servicios")).toBeInTheDocument()
    expect(screen.queryByText(/Todavía no cargaste ningún servicio/)).not.toBeInTheDocument()

    falla = false
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText(/Todavía no cargaste ningún servicio/)).toBeInTheDocument()
  })
})

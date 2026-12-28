// @vitest-environment jsdom
/**
 * La clave de idempotencia sigue a lo que se cobra: reabrir el cobro del mismo
 * carrito después de un corte no puede registrar la venta dos veces.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, fireEvent, waitFor } from "@testing-library/react"
import { PosCheckoutDialog } from "@/components/pos/pos-checkout-dialog"
import { firmaVenta } from "@/components/pos/pos-payload"
import type { DescuentoConfig, PosCartItem, PosCliente } from "@/components/pos/pos-types"
import { botonConfirmarListo } from "./checkout-test-utils"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }),
}))
const showError = vi.fn()
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: (...a: unknown[]) => showError(...a), showSuccess: vi.fn() }),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u1", role: "ADMIN" } } }),
}))

const item = (over: Partial<PosCartItem> = {}): PosCartItem => ({
  lineId: "l1", inventarioId: "inv1", nombre: "Teclado", codigo: "",
  precioUnitario: 1000, cantidad: 1, stockDisponible: 10,
  diasGarantia: 0, trackeaSeries: false, serieIds: [],
  ...over,
})
const SIN_CLIENTE: PosCliente = { id: null, nombre: "", telefono: "" }

let claves: string[]
let respuestaPerdida: boolean
let stock: number

function stubFetch() {
  claves = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/check-stock")) return { ok: true, json: async () => ({ stock: { inv1: stock } }) }
    if (url.includes("/recargos-metodo")) return { ok: true, json: async () => ({ recargos: [] }) }
    if (url.includes("/operadores")) return { ok: true, json: async () => [] }
    if (url === "/api/ventas") {
      claves.push(JSON.parse(init!.body as string).idempotencyKey)
      if (respuestaPerdida) throw new TypeError("Failed to fetch")
    }
    return { ok: true, json: async () => ({ id: "v1" }) }
  }))
}

describe("PosCheckoutDialog: clave de idempotencia", () => {
  const onComplete = vi.fn()
  const dialogo = (open: boolean, items: PosCartItem[]) => (
    <PosCheckoutDialog open={open} onClose={() => {}} items={items} cliente={SIN_CLIENTE} onComplete={onComplete} />
  )

  beforeEach(() => {
    showError.mockClear()
    onComplete.mockClear()
    respuestaPerdida = false
    stock = 10
    stubFetch()
  })

  async function confirmar(intento: number) {
    fireEvent.click(await botonConfirmarListo())
    await waitFor(() => expect(claves).toHaveLength(intento))
  }

  it("cerrar y volver a cobrar el mismo carrito tras un corte manda la misma clave", async () => {
    respuestaPerdida = true
    const { rerender } = render(dialogo(true, [item()]))
    await confirmar(1)
    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1))

    rerender(dialogo(false, [item()]))
    respuestaPerdida = false
    rerender(dialogo(true, [item()]))
    await confirmar(2)
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(claves[0]).toBeTruthy()
    expect(claves[1]).toBe(claves[0])
  })

  it("era la última unidad y la venta sí entró: el reintento no se frena por stock", async () => {
    respuestaPerdida = true
    stock = 1
    render(dialogo(true, [item()]))
    await confirmar(1)
    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1))

    respuestaPerdida = false
    stock = 0
    await confirmar(2)
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(claves[1]).toBe(claves[0])
  })

  it("si el carrito cambió, la clave es nueva", async () => {
    respuestaPerdida = true
    const { rerender } = render(dialogo(true, [item()]))
    await confirmar(1)
    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1))

    rerender(dialogo(false, [item()]))
    rerender(dialogo(true, [item({ cantidad: 2 })]))
    await confirmar(2)
    expect(claves[1]).not.toBe(claves[0])
  })

  it("después de una venta exitosa la clave no se vuelve a usar", async () => {
    const { rerender } = render(dialogo(true, [item()]))
    await confirmar(1)
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))

    rerender(dialogo(false, []))
    rerender(dialogo(true, [item()]))
    await confirmar(2)
    expect(claves[1]).not.toBe(claves[0])
  })

  it("dos ventas iguales seguidas no comparten clave, ni si la primera quedó sin respuesta", async () => {
    respuestaPerdida = true
    const { rerender } = render(dialogo(true, [item({ lineId: "pos_1" })]))
    await confirmar(1)
    await waitFor(() => expect(showError).toHaveBeenCalledTimes(1))

    rerender(dialogo(false, []))
    rerender(dialogo(true, [item({ lineId: "pos_2" })]))
    await confirmar(2)
    expect(claves[1]).not.toBe(claves[0])
  })
})

describe("firmaVenta", () => {
  type Entrada = Parameters<typeof firmaVenta>[0]
  const base: Entrada = { items: [item({ trackeaSeries: true, serieIds: ["s1"] })], cliente: SIN_CLIENTE, descuentoGlobal: null, cotizacionId: null }
  const conItem = (over: Partial<PosCartItem>): Entrada => ({ ...base, items: [{ ...base.items[0], ...over }] })
  const global: DescuentoConfig = { tipo: "MONTO", valor: 100 }

  it.each<[string, Entrada]>([
    ["cantidad", conItem({ cantidad: 2 })],
    ["precio", conItem({ precioUnitario: 900 })],
    ["descuento de línea en monto", conItem({ tipoDescuento: "MONTO", descuento: 50 })],
    ["descuento de línea en porcentaje", conItem({ tipoDescuento: "PORCENTAJE", porcentajeDescuento: 10 })],
    ["serie", conItem({ serieIds: ["s2"] })],
    ["línea agregada de nuevo", conItem({ lineId: "l2" })],
    ["cliente", { ...base, cliente: { id: "c1", nombre: "Ana", telefono: "" } }],
    ["pedido", { ...base, cotizacionId: "cot-1" }],
    ["descuento global", { ...base, descuentoGlobal: global }],
  ])("cambia con: %s", (_nombre, otra) => {
    expect(firmaVenta(otra)).not.toBe(firmaVenta(base))
  })

  it("no cambia con el stock ni con la cotización de una línea en divisa", () => {
    expect(firmaVenta(conItem({ stockDisponible: 3 }))).toBe(firmaVenta(base))
    const usd = (precioUnitario: number) => conItem({ moneda: "USD", precioOrigen: 10, precioUnitario })
    expect(firmaVenta(usd(15000))).toBe(firmaVenta(usd(15500)))
  })
})

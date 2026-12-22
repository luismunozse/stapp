// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { PosCheckoutDialog } from "@/components/pos/pos-checkout-dialog"
import type { PosCartItem, PosCliente } from "@/components/pos/pos-types"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showSuccess: vi.fn() }),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u1", role: "ADMIN" } } }),
}))

function buildItem(): PosCartItem {
  return {
    lineId: "l1", inventarioId: "inv1", nombre: "Teclado", codigo: "",
    precioUnitario: 1000, cantidad: 1, stockDisponible: 10,
    diasGarantia: 0, descuento: 0, tipoDescuento: "MONTO",
    porcentajeDescuento: 0, trackeaSeries: false, serieIds: [],
  }
}

const calls: Array<{ url: string; body: any }> = []

function stubFetch() {
  calls.length = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(init.body as string) : null
      calls.push({ url, body })
      if (url.startsWith("/api/clientes?search=")) {
        return { ok: true, json: async () => ({ data: [{ id: "c9", nombre: "Beto Pérez", telefono: "351555" }] }) }
      }
      if (url === "/api/clientes") {
        return { ok: true, status: 201, json: async () => ({ id: "c10", nombre: body.nombre, telefono: body.telefono }) }
      }
      if (url.includes("/recargos-metodo")) return { ok: true, json: async () => ({ recargos: [] }) }
      if (url.includes("/operadores")) return { ok: true, json: async () => [] }
      return { ok: true, json: async () => ({ saldo: 0 }) }
    })
  )
}

function renderDialog(cliente: Partial<PosCliente>, onSetCliente?: (c: PosCliente) => void) {
  return render(
    <PosCheckoutDialog
      open
      onClose={() => {}}
      items={[buildItem()]}
      cliente={{ id: null, nombre: "", telefono: "", ...cliente }}
      onComplete={() => {}}
      onSetCliente={onSetCliente}
    />
  )
}

describe("PosCheckoutDialog — cobrar ahora o dejar pendiente", () => {
  beforeEach(stubFetch)

  it("muestra las dos opciones y arranca en 'Cobrar ahora'", async () => {
    renderDialog({ id: "c1", nombre: "Ana" })

    expect(await screen.findByRole("radio", { name: /cobrar ahora/i })).toHaveAttribute("aria-checked", "true")
    const pendiente = screen.getByRole("radio", { name: /dejar pendiente/i })
    expect(pendiente).toHaveAttribute("aria-checked", "false")
    // El fiado se sigue llamando fiado
    expect(pendiente).toHaveAccessibleName(/fiar \/ cuenta corriente/i)
  })

  it("'Dejar pendiente' deja todo el total pendiente y avisa que no entra plata a la caja", async () => {
    renderDialog({ id: "c1", nombre: "Ana" })

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))

    expect(screen.getByText(/venta sin pago/i)).toBeInTheDocument()
    expect(screen.getByText(/no entra plata a la caja/i)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /confirmar venta con saldo/i })).toBeInTheDocument()
  })

  it("la entrega a cuenta muestra el saldo que queda pendiente", async () => {
    renderDialog({ id: "c1", nombre: "Ana" })

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
    fireEvent.click(screen.getByRole("button", { name: /entrega a cuenta/i }))
    fireEvent.change(screen.getAllByLabelText(/Monto \*/)[0], { target: { value: "300" } })

    expect(screen.getByText("$700")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /sin entrega/i }))
    expect(screen.getByText(/venta sin pago/i)).toBeInTheDocument()
  })

  it("sin cliente, 'Dejar pendiente' no está bloqueado: pide elegir el cliente y frena el confirmar", async () => {
    renderDialog({}, vi.fn())

    const pendiente = await screen.findByRole("radio", { name: /dejar pendiente/i })
    expect(pendiente).toBeEnabled()
    fireEvent.click(pendiente)

    expect(screen.getByText(/a quién le queda el saldo/i)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /confirmar venta/i })).toBeDisabled()
  })

  it("busca y elige un cliente existente sin salir del cobro", async () => {
    const onSetCliente = vi.fn()
    renderDialog({}, onSetCliente)

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
    fireEvent.change(screen.getByLabelText(/buscar cliente/i), { target: { value: "beto" } })
    fireEvent.click(await screen.findByRole("button", { name: /beto pérez/i }))

    expect(onSetCliente).toHaveBeenCalledWith({ id: "c9", nombre: "Beto Pérez", telefono: "351555" })
  })

  it("crea un cliente nuevo con lo que se tipeó en el carrito y lo usa", async () => {
    const onSetCliente = vi.fn()
    renderDialog({ nombre: "Carla", telefono: "351444" }, onSetCliente)

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
    fireEvent.click(screen.getByRole("button", { name: /cliente nuevo/i }))
    expect(screen.getByLabelText(/nombre del cliente/i)).toHaveValue("Carla")
    fireEvent.click(screen.getByRole("button", { name: /crear y usar/i }))

    await waitFor(() => expect(onSetCliente).toHaveBeenCalledWith({ id: "c10", nombre: "Carla", telefono: "351444" }))
    const alta = calls.find((c) => c.url === "/api/clientes")!
    expect(alta.body).toMatchObject({ nombre: "Carla", telefono: "351444" })
    expect(alta.body.idempotencyKey).toEqual(expect.any(String))
  })

  it("no crea el cliente si falta el teléfono", async () => {
    const onSetCliente = vi.fn()
    renderDialog({}, onSetCliente)

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
    fireEvent.click(screen.getByRole("button", { name: /cliente nuevo/i }))
    fireEvent.change(screen.getByLabelText(/nombre del cliente/i), { target: { value: "Dani" } })
    fireEvent.click(screen.getByRole("button", { name: /crear y usar/i }))

    expect(await screen.findByRole("alert")).toHaveTextContent(/completá nombre y teléfono/i)
    expect(calls.some((c) => c.url === "/api/clientes")).toBe(false)
    expect(onSetCliente).not.toHaveBeenCalled()
  })
})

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
/** Respuestas propias de cada test, por URL; lo que no esté acá usa la de siempre. */
let respuestas: Record<string, (body: any) => { ok: boolean; status?: number; json: () => Promise<any> }> = {}

function stubFetch() {
  calls.length = 0
  respuestas = {}
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(init.body as string) : null
      calls.push({ url, body })
      const propia = Object.keys(respuestas).find((u) => url === u || (u.endsWith("=") && url.startsWith(u)))
      if (propia) return respuestas[propia](body)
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

function renderDialog(cliente: Partial<PosCliente>, onSetCliente?: (c: PosCliente, descuentoPct?: number) => void) {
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

    expect(onSetCliente).toHaveBeenCalledWith({ id: "c9", nombre: "Beto Pérez", telefono: "351555" }, 0)
  })

  it("crea un cliente nuevo con lo que se tipeó en el carrito y lo usa", async () => {
    const onSetCliente = vi.fn()
    renderDialog({ nombre: "Carla", telefono: "351444" }, onSetCliente)

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
    fireEvent.click(screen.getByRole("button", { name: /cliente nuevo/i }))
    expect(screen.getByLabelText(/nombre del cliente/i)).toHaveValue("Carla")
    fireEvent.click(screen.getByRole("button", { name: /crear y usar/i }))

    await waitFor(() => expect(onSetCliente).toHaveBeenCalledWith({ id: "c10", nombre: "Carla", telefono: "351444" }, 0))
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

  it("un cliente mayorista elegido en el cobro trae su descuento, igual que en el carrito", async () => {
    const onSetCliente = vi.fn()
    renderDialog({}, onSetCliente)
    respuestas["/api/clientes?search="] = () => ({
      ok: true,
      json: async () => ({
        data: [{ id: "c9", nombre: "Beto Pérez", telefono: "351555", tipoPrecio: "MAYORISTA", descuentoPct: 15 }],
      }),
    })

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
    fireEvent.change(screen.getByLabelText(/buscar cliente/i), { target: { value: "beto" } })
    fireEvent.click(await screen.findByRole("button", { name: /beto pérez/i }))

    expect(onSetCliente).toHaveBeenCalledWith({ id: "c9", nombre: "Beto Pérez", telefono: "351555" }, 15)
  })

  it("si la búsqueda falla lo dice y deja reintentar, no dice que no hay clientes", async () => {
    renderDialog({}, vi.fn())
    respuestas["/api/clientes?search="] = () => ({ ok: false, status: 500, json: async () => ({ error: "x" }) })

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
    fireEvent.change(screen.getByLabelText(/buscar cliente/i), { target: { value: "beto" } })

    expect(await screen.findByText(/no pudimos buscar los clientes/i)).toBeInTheDocument()
    expect(screen.queryByText(/no hay clientes con ese dato/i)).not.toBeInTheDocument()

    delete respuestas["/api/clientes?search="]
    fireEvent.click(screen.getByRole("button", { name: /reintentar/i }))
    expect(await screen.findByRole("button", { name: /beto pérez/i })).toBeInTheDocument()
  })

  it("no dice que no hay clientes antes de haber buscado", async () => {
    renderDialog({}, vi.fn())
    respuestas["/api/clientes?search="] = () => ({ ok: true, json: async () => ({ data: [] }) })

    fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
    fireEvent.change(screen.getByLabelText(/buscar cliente/i), { target: { value: "zzz" } })

    expect(screen.queryByText(/no hay clientes con ese dato/i)).not.toBeInTheDocument()
    expect(await screen.findByText(/no hay clientes con ese dato/i)).toBeInTheDocument()
  })

  describe("teléfono que ya está en otra ficha", () => {
    const repetido = (quienes: string | null) => (body: any) =>
      body.permitirTelefonoRepetido
        ? { ok: true, status: 201, json: async () => ({ id: "c11", nombre: body.nombre, telefono: body.telefono }) }
        : {
            ok: false,
            status: 409,
            json: async () => ({ error: "Ya existe un cliente con ese teléfono", code: "TELEFONO_REPETIDO", quienes }),
          }

    async function intentarAlta(onSetCliente: any, quienes: string | null = "Beto Pérez") {
      renderDialog({ nombre: "Carla", telefono: "351555" }, onSetCliente)
      respuestas["/api/clientes"] = repetido(quienes)
      fireEvent.click(await screen.findByRole("radio", { name: /dejar pendiente/i }))
      fireEvent.click(screen.getByRole("button", { name: /cliente nuevo/i }))
      fireEvent.click(screen.getByRole("button", { name: /crear y usar/i }))
      expect(await screen.findByRole("alert")).toHaveTextContent(/ya está/i)
    }

    it("avisa de quién es y lo agrega solo si el cajero lo confirma", async () => {
      const onSetCliente = vi.fn()
      await intentarAlta(onSetCliente)
      expect(screen.getByRole("alert")).toHaveTextContent("Beto Pérez")
      expect(onSetCliente).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole("button", { name: /agregar igual/i }))

      await waitFor(() =>
        expect(onSetCliente).toHaveBeenCalledWith({ id: "c11", nombre: "Carla", telefono: "351555" }, 0)
      )
      const altas = calls.filter((c) => c.url === "/api/clientes")
      expect(altas.map((c) => !!c.body.permitirTelefonoRepetido)).toEqual([false, true])
    })

    it("deja usar la ficha que ya existe: busca por ese teléfono", async () => {
      const onSetCliente = vi.fn()
      await intentarAlta(onSetCliente)

      fireEvent.click(screen.getByRole("button", { name: /usar el que ya está/i }))
      fireEvent.click(await screen.findByRole("button", { name: /beto pérez/i }))

      expect(calls.some((c) => c.url.startsWith("/api/clientes?search=351555"))).toBe(true)
      expect(onSetCliente).toHaveBeenCalledWith({ id: "c9", nombre: "Beto Pérez", telefono: "351555" }, 0)
    })

    it("a quien no ve los teléfonos no le ofrece buscar por ese número", async () => {
      await intentarAlta(vi.fn(), null)
      expect(screen.queryByRole("button", { name: /usar el que ya está/i })).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: /agregar igual/i })).toBeInTheDocument()
    })
  })
})

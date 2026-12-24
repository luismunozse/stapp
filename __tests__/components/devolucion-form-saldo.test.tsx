// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react"
import { DevolucionForm } from "@/components/ventas/devolucion-form"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}` }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn(), showSuccess: vi.fn().mockResolvedValue(undefined) }),
}))

const items = [
  { id: "iv1", inventarioId: "inv1", descripcion: "Teclado", cantidad: 1, precioUnitario: 200 },
  { id: "iv2", inventarioId: "inv2", descripcion: "Mouse", cantidad: 2, precioUnitario: 50 },
]

describe("DevolucionForm — saldo pendiente y devoluciones previas", () => {
  beforeEach(() => vi.unstubAllGlobals())

  it("descuenta primero lo que el cliente debe y reembolsa solo el resto", () => {
    render(
      <DevolucionForm
        open
        onOpenChange={() => {}}
        venta={{ id: "v1", numeroVenta: 1, total: 300, clienteId: "c1", saldoPendiente: 150, items }}
        onSuccess={() => {}}
      />
    )

    fireEvent.click(screen.getByRole("checkbox", { name: /devolver teclado/i }))

    expect(screen.getByText("Se descuenta del saldo pendiente:").closest("div")).toHaveTextContent("-$150")
    const total = screen.getByText("Total a reembolsar:").closest("div") as HTMLElement
    expect(within(total).getByText("$50")).toBeInTheDocument()
  })

  it("no ofrece lo ya devuelto y limita la cantidad a lo que queda", () => {
    render(
      <DevolucionForm
        open
        onOpenChange={() => {}}
        venta={{
          id: "v1",
          numeroVenta: 1,
          total: 300,
          items,
          devoluciones: [{ montoDevolucion: 250, items: [{ itemVentaId: "iv1", cantidad: 1 }, { itemVentaId: "iv2", cantidad: 1 }] }],
        }}
        onSuccess={() => {}}
      />
    )

    expect(screen.getByRole("checkbox", { name: /devolver teclado/i })).toBeDisabled()
    fireEvent.click(screen.getByRole("checkbox", { name: /devolver mouse/i }))
    expect(screen.getByText("Máximo: 1")).toBeInTheDocument()
  })

  it("sin cliente no ofrece cuenta corriente, y 'crédito en tienda' ya no existe", () => {
    render(
      <DevolucionForm
        open
        onOpenChange={() => {}}
        venta={{ id: "v1", numeroVenta: 1, total: 300, items }}
        onSuccess={() => {}}
      />
    )
    fireEvent.click(screen.getByRole("checkbox", { name: /devolver teclado/i }))

    const select = screen.getByLabelText(/método de reembolso/i)
    const opciones = within(select).getAllByRole("option").map((o) => o.getAttribute("value"))
    expect(opciones).not.toContain("CREDITO_TIENDA")
    expect(opciones).not.toContain("CUENTA_CORRIENTE")
  })

  it("doble click registra una sola devolución y manda clave de idempotencia", async () => {
    let resolver: (v: unknown) => void = () => {}
    const fetchMock = vi.fn(
      () => new Promise((r) => { resolver = r })
    )
    vi.stubGlobal("fetch", fetchMock)
    const onSuccess = vi.fn()
    render(
      <DevolucionForm
        open
        onOpenChange={() => {}}
        venta={{ id: "v1", numeroVenta: 1, total: 300, items, pagos: [{ metodoPago: "EFECTIVO", monto: 300 }] }}
        onSuccess={onSuccess}
      />
    )

    fireEvent.click(screen.getByRole("checkbox", { name: /devolver teclado/i }))
    fireEvent.change(screen.getByLabelText(/motivo/i), { target: { value: "Falla" } })
    const boton = screen.getByRole("button", { name: /registrar devolución/i })
    fireEvent.click(boton)
    fireEvent.click(boton)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const enviado = JSON.parse((fetchMock.mock.calls[0] as any)[1].body)
    expect(enviado.idempotencyKey).toEqual(expect.any(String))
    expect(enviado.items[0]).not.toHaveProperty("inventarioId")

    resolver({ ok: true, json: async () => ({ id: "d1" }) })
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("DevolucionForm — cómo se devuelve la plata", () => {
  let enviados: any[]
  beforeEach(() => {
    enviados = []
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      enviados.push(JSON.parse(String(init.body)))
      return { ok: true, json: async () => ({ id: "d1" }) }
    }))
  })

  const abrir = (extra: Record<string, unknown>) => {
    render(
      <DevolucionForm
        open
        onOpenChange={() => {}}
        venta={{ id: "v1", numeroVenta: 1, total: 300, items, ...extra }}
        onSuccess={() => {}}
      />
    )
    fireEvent.click(screen.getByRole("checkbox", { name: /devolver teclado/i }))
    fireEvent.change(screen.getByLabelText(/motivo/i), { target: { value: "Falla" } })
  }
  const metodo = () => screen.getByLabelText(/método de reembolso/i) as HTMLSelectElement
  const registrar = () => fireEvent.click(screen.getByRole("button", { name: /registrar devolución/i }))

  it.each([
    ["EFECTIVO", "EFECTIVO"],
    ["TRANSFERENCIA", "TRANSFERENCIA"],
    ["TARJETA_CREDITO", "TARJETA"],
  ])("cobrada con %s: arranca elegido %s y así se registra", async (cobro, esperado) => {
    abrir({ pagos: [{ metodoPago: cobro, monto: 300 }] })
    expect(metodo().value).toBe(esperado)
    registrar()
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0].metodoReembolso).toBe(esperado)
  })

  it.each([
    ["varios medios", { pagos: [{ metodoPago: "EFECTIVO", monto: 100 }, { metodoPago: "TRANSFERENCIA", monto: 200 }] }],
    ["no se sabe", {}],
  ])("%s: no registra hasta que se elige", async (_caso, extra) => {
    abrir(extra)
    expect(metodo().value).toBe("")
    registrar()
    expect(await screen.findByRole("alert")).toHaveTextContent(/elegí cómo le devolvés los \$200/i)
    expect(enviados).toHaveLength(0)

    fireEvent.change(metodo(), { target: { value: "EFECTIVO" } })
    registrar()
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0].metodoReembolso).toBe("EFECTIVO")
  })

  it("Sin reembolso se elige a propósito, explica que no sale plata y no manda método", async () => {
    abrir({ pagos: [{ metodoPago: "EFECTIVO", monto: 300 }] })
    fireEvent.change(metodo(), { target: { value: "SIN_REEMBOLSO" } })
    expect(screen.getByText(/no sale nada de la caja/i)).toBeInTheDocument()
    expect(screen.getByText("Total a reembolsar:").closest("div")).toHaveTextContent("$0")
    registrar()
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(enviados[0]).not.toHaveProperty("metodoReembolso")
  })

  it("venta a cuenta sin nada cobrado: no pide método y se registra", async () => {
    abrir({ clienteId: "c1", saldoPendiente: 300, pagos: [] })
    expect(screen.queryByLabelText(/método de reembolso/i)).not.toBeInTheDocument()
    registrar()
    await waitFor(() => expect(enviados).toHaveLength(1))
  })
})

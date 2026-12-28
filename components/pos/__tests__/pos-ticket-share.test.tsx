// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { PosTicketShare } from "@/components/pos/pos-ticket-share"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, timezone: "America/Argentina/Buenos_Aires" }),
}))
vi.mock("html2canvas", () => ({ default: vi.fn() }))

const BASE = {
  id: "v1",
  numeroVenta: 3,
  clienteNombre: "Ana",
  items: [{ descripcion: "Cable", cantidad: 1, precioUnitario: 100 }],
  total: 100,
  metodoPago: "EFECTIVO",
}

function setup(clienteTelefono: string | null) {
  const buildManualWhatsAppUrl = vi.fn(() => "https://wa.me/test")
  render(
    <PosTicketShare
      ventaData={{ ...BASE, clienteTelefono }}
      countryCode="AR"
      buildManualWhatsAppUrl={buildManualWhatsAppUrl}
    />
  )
  fireEvent.click(screen.getByRole("button", { name: /enviar/i }))
  return { buildManualWhatsAppUrl }
}

describe("PosTicketShare — menú Enviar", () => {
  it("el control de descargar imagen tiene etiqueta de texto visible", () => {
    setup("1155550000")
    const boton = screen.getByRole("button", { name: /descargar imagen/i })
    expect(boton).toHaveTextContent(/descargar imagen/i)
  })

  it("con teléfono registrado ofrece WhatsApp y no pide teléfono", () => {
    setup("1155550000")
    expect(screen.getByRole("button", { name: /whatsapp/i })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/teléfono/i)).not.toBeInTheDocument()
  })

  it("sin teléfono registrado muestra el campo de teléfono y arma el enlace manual", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null)
    const { buildManualWhatsAppUrl } = setup(null)
    const input = screen.getByPlaceholderText(/teléfono/i)
    const wa = screen.getByRole("button", { name: /whatsapp/i })
    expect(wa).toBeDisabled()
    fireEvent.change(input, { target: { value: " 1122223333 " } })
    fireEvent.click(wa)
    expect(buildManualWhatsAppUrl).toHaveBeenCalledWith("1122223333")
    expect(open).toHaveBeenCalledWith("https://wa.me/test", "_blank")
    open.mockRestore()
  })
})

// Los datos son los que devuelve POST /api/ventas (formatVenta): antes la imagen leía `iva_monto`,
// que esa respuesta no trae, y el IVA no salía nunca con una sola tasa.
describe("PosTicketShare — IVA", () => {
  const dos = [
    { tasa: 21, base: 1210, neto: 1000, iva: 210 },
    { tasa: 10.5, base: 1105, neto: 1000, iva: 105 },
  ]

  it("con dos tasas muestra una fila por tasa", () => {
    render(
      <PosTicketShare
        ventaData={{ ...BASE, subtotal: 2000, total: 2315, ivaRegimen: "ADITIVO", ivaTasa: 21, ivaMonto: 315, ivaPorTasa: dos }}
        countryCode="AR"
      />
    )
    expect(screen.getByText("IVA (21%):")).toBeInTheDocument()
    expect(screen.getByText("IVA (10,5%):")).toBeInTheDocument()
  })

  it("con una sola tasa la rotula con la tasa del producto, no con la del negocio", () => {
    render(
      <PosTicketShare
        ventaData={{ ...BASE, subtotal: 1000, total: 1105, ivaRegimen: "ADITIVO", ivaTasa: 21, ivaMonto: 105, ivaPorTasa: [dos[1]] }}
        countryCode="AR"
      />
    )
    expect(screen.getByText("IVA (10,5%):")).toBeInTheDocument()
    expect(screen.queryByText("IVA (21%):")).not.toBeInTheDocument()
  })

  it("sin IVA no agrega filas", () => {
    render(<PosTicketShare ventaData={{ ...BASE, ivaRegimen: null, ivaMonto: null, ivaPorTasa: null }} countryCode="AR" />)
    expect(screen.queryByText(/^IVA/)).not.toBeInTheDocument()
  })
})

describe("PosTicketShare — saldo", () => {
  it("una venta con pago parcial muestra lo pagado y lo que falta", () => {
    render(
      <PosTicketShare
        ventaData={{ ...BASE, pagos: [{ metodoPago: "EFECTIVO", monto: 40 }], saldoPendiente: 60 }}
        countryCode="AR"
      />
    )
    expect(screen.getByText("Pagado (Efectivo):").parentElement).toHaveTextContent("$40")
    expect(screen.getByText("Saldo pendiente:").parentElement).toHaveTextContent("$60")
  })

  it("una venta pagada no habla de saldo", () => {
    render(<PosTicketShare ventaData={{ ...BASE, saldoPendiente: 0 }} countryCode="AR" />)
    expect(screen.queryByText(/saldo/i)).not.toBeInTheDocument()
  })
})

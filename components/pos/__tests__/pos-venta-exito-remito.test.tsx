// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { PosVentaExito } from "@/components/pos/pos-venta-exito"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, timezone: "America/Argentina/Buenos_Aires" }),
}))
vi.mock("html2canvas", () => ({ default: vi.fn() }))

const VENTA_FIADA = {
  id: "v1",
  numeroVenta: 12,
  clienteNombre: "Ana Pérez",
  total: 1500,
  saldoPendiente: 1500,
  metodoPago: "CUENTA_CORRIENTE",
  items: [{ descripcion: "Teclado", cantidad: 1, precioUnitario: 1500, subtotal: 1500 }],
  pagos: [],
  garantias: [],
}

function setup(over: Record<string, any> = {}) {
  const props = {
    venta: VENTA_FIADA,
    cobro: null,
    onClose: vi.fn(),
    onPrint: vi.fn(),
    printer: { connected: false, printing: false },
    facturacion: { disponible: false, emitiendo: false, comprobante: null, error: null, onEmitir: vi.fn() },
    countryCode: "AR",
    buildManualWhatsAppUrl: vi.fn(() => "https://wa.me/x"),
    ...over,
  }
  render(<PosVentaExito {...(props as any)} />)
  return props
}

describe("PosVentaExito — remito de una venta con saldo pendiente", () => {
  let pestana: { location: { href: string }; close: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    pestana = { location: { href: "" }, close: vi.fn() }
    vi.stubGlobal("open", vi.fn(() => pestana))
  })

  it("un admin genera el remito y lo abre en la pestaña abierta en el click", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ id: "f1" }) }))
    vi.stubGlobal("fetch", fetchMock)
    setup({ puedeGenerarRemito: true })

    fireEvent.click(screen.getByRole("button", { name: /remito/i }))

    await waitFor(() => expect(pestana.location.href).toBe("/api/facturacion/f1/pdf"))
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/facturacion/generar",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ ventaId: "v1" }) })
    )

    // El segundo click reabre el mismo remito, no intenta generar otro
    fireEvent.click(screen.getByRole("button", { name: /remito/i }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(window.open).toHaveBeenLastCalledWith("/api/facturacion/f1/pdf", "_blank")
  })

  it("si el servidor rechaza, cierra la pestaña y muestra el error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({ error: "Ya existe un remito para esta venta" }) })))
    setup({ puedeGenerarRemito: true })

    fireEvent.click(screen.getByRole("button", { name: /remito/i }))

    expect(await screen.findByText("Ya existe un remito para esta venta")).toBeInTheDocument()
    expect(pestana.close).toHaveBeenCalled()
  })

  it("quien no es admin no ve el botón y se le explica dónde está el saldo", () => {
    setup({ puedeGenerarRemito: false })
    expect(screen.queryByRole("button", { name: /remito/i })).not.toBeInTheDocument()
    expect(screen.getByText(/el remito lo genera un administrador/i)).toBeInTheDocument()
  })

  it("una venta cobrada entera no ofrece remito", () => {
    setup({ puedeGenerarRemito: true, venta: { ...VENTA_FIADA, saldoPendiente: 0, pagos: [{ metodoPago: "EFECTIVO", monto: 1500 }] } })
    expect(screen.queryByRole("button", { name: /remito/i })).not.toBeInTheDocument()
  })
})

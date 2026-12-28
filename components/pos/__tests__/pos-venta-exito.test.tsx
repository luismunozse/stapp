// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, within, act } from "@testing-library/react"
import { PosVentaExito, textoGarantias } from "@/components/pos/pos-venta-exito"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, timezone: "America/Argentina/Buenos_Aires" }),
}))
vi.mock("html2canvas", () => ({ default: vi.fn() }))

const VENTA = {
  id: "v1",
  numeroVenta: 12,
  clienteNombre: "Ana Pérez",
  clienteTelefono: "1155550000",
  total: 1500,
  metodoPago: "EFECTIVO",
  items: [
    { descripcion: "Teclado", cantidad: 1, precioUnitario: 1000, subtotal: 1000 },
    { descripcion: "Mouse", cantidad: 2, precioUnitario: 250, subtotal: 500 },
  ],
  pagos: [{ metodoPago: "EFECTIVO", monto: 1500 }],
  garantias: [],
}

function setup(over: Record<string, any> = {}) {
  const props = {
    venta: VENTA,
    cobro: null,
    onClose: vi.fn(),
    onPrint: vi.fn(),
    printer: { connected: false, printing: false, impreso: null },
    facturacion: { disponible: false, emitiendo: false, comprobante: null, error: null, onEmitir: vi.fn() },
    plantillaCorta: undefined,
    countryCode: "AR",
    buildManualWhatsAppUrl: vi.fn(() => "https://wa.me/x"),
    ...over,
  }
  render(<PosVentaExito {...(props as any)} />)
  return props
}

describe("textoGarantias", () => {
  it("singular y plural sin '(s)'", () => {
    expect(textoGarantias(1)).toBe("1 certificado de garantía generado")
    expect(textoGarantias(3)).toBe("3 certificados de garantía generados")
  })
})

describe("PosVentaExito — héroe", () => {
  it("muestra el vuelto como héroe en efectivo con monto recibido", () => {
    setup({ cobro: { montoRecibido: 2000, vuelto: 500 } })
    const hero = screen.getByTestId("venta-exito-hero")
    expect(within(hero).getByText("Vuelto")).toBeInTheDocument()
    expect(within(hero).getByText("$500")).toBeInTheDocument()
    expect(within(hero).getByText(/Recibido \$2000/)).toBeInTheDocument()
  })

  it("sin cobro, el total es el héroe y no hay vuelto", () => {
    setup()
    const hero = screen.getByTestId("venta-exito-hero")
    expect(within(hero).getByText("Total")).toBeInTheDocument()
    expect(within(hero).getByText("$1500")).toBeInTheDocument()
    expect(screen.queryByText("Vuelto")).not.toBeInTheDocument()
  })
})

// El ticket oculto para html2canvas también contiene estos textos: se busca
// solo dentro del detalle visible.
const detalle = () => within(screen.getByRole("region", { name: "Detalle de la venta" }))

describe("PosVentaExito — comprobante", () => {
  it("muestra cliente, ítems y medio de pago", () => {
    setup()
    expect(detalle().getByText("Ana Pérez")).toBeInTheDocument()
    expect(detalle().getByText(/Teclado/)).toBeInTheDocument()
    expect(detalle().getByText("Efectivo")).toBeInTheDocument()
  })

  it("colapsa ítems largos con 'y N más' y los expande", () => {
    const items = Array.from({ length: 5 }, (_, i) => ({
      descripcion: `Prod ${i + 1}`, cantidad: 1, precioUnitario: 10, subtotal: 10,
    }))
    setup({ venta: { ...VENTA, items } })
    expect(detalle().getByText(/Prod 3/)).toBeInTheDocument()
    expect(detalle().queryByText(/Prod 4/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /y 2 más/i }))
    expect(detalle().getByText(/Prod 5/)).toBeInTheDocument()
  })
})

describe("PosVentaExito — estados", () => {
  it("pluraliza los certificados de garantía", () => {
    setup({ venta: { ...VENTA, garantias: [{ numeroGarantia: 1, diasValidez: 30 }] } })
    expect(screen.getByText("1 certificado de garantía generado")).toBeInTheDocument()
  })

  it("dice 'Ticket impreso' solo si se imprimió", () => {
    setup({ printer: { connected: true, printing: false, impreso: true } })
    expect(screen.getByText("Ticket impreso")).toBeInTheDocument()
  })

  it("con la impresora conectada pero sin haber impreso no afirma nada", () => {
    setup({ printer: { connected: true, printing: false, impreso: null } })
    expect(screen.queryByText(/ticket impreso/i)).not.toBeInTheDocument()
  })

  it("si falló la impresora lo dice, aunque ya figure desconectada, y deja reintentar", () => {
    const { onPrint } = setup({ printer: { connected: false, printing: false, impreso: false } })
    expect(screen.getByText(/no se pudo imprimir el ticket/i)).toBeInTheDocument()
    expect(screen.queryByText("Ticket impreso")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(onPrint).toHaveBeenCalledTimes(1)
  })

  it("muestra la factura emitida con el enlace 'Ver factura'", () => {
    setup({
      facturacion: {
        disponible: true, emitiendo: false, error: null, onEmitir: vi.fn(),
        comprobante: { tipo: "B", numero: 33, pdf_url: "https://x/f.pdf" },
      },
    })
    expect(screen.getByRole("link", { name: "Ver factura" })).toHaveAttribute("href", "https://x/f.pdf")
  })

  it("muestra el error de facturación", () => {
    setup({
      facturacion: {
        disponible: true, emitiendo: false, comprobante: null, onEmitir: vi.fn(),
        error: "CUIT inválido",
      },
    })
    expect(screen.getByText("CUIT inválido")).toBeInTheDocument()
  })
})

describe("PosVentaExito — acciones", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("Factura solo aparece si la facturación está disponible", () => {
    setup()
    expect(screen.queryByRole("button", { name: /factura/i })).not.toBeInTheDocument()
  })

  it("Factura no emite con un toque: pide confirmar y recién ahí emite", () => {
    const onEmitir = vi.fn()
    setup({ facturacion: { disponible: true, emitiendo: false, comprobante: null, error: null, onEmitir } })
    fireEvent.click(screen.getByRole("button", { name: /factura/i }))
    const dialogo = within(screen.getByRole("dialog", { name: /emitir la factura electrónica/i }))
    expect(dialogo.getByText(/solo se puede anular con una nota de crédito/i)).toBeInTheDocument()
    expect(onEmitir).not.toHaveBeenCalled()
    fireEvent.click(dialogo.getByRole("button", { name: "Emitir factura" }))
    expect(onEmitir).toHaveBeenCalledTimes(1)
  })

  it("cancelar la confirmación no emite", () => {
    const onEmitir = vi.fn()
    setup({ facturacion: { disponible: true, emitiendo: false, comprobante: null, error: null, onEmitir } })
    fireEvent.click(screen.getByRole("button", { name: /factura/i }))
    fireEvent.click(within(screen.getByRole("dialog", { name: /emitir la factura electrónica/i })).getByRole("button", { name: "Cancelar" }))
    expect(onEmitir).not.toHaveBeenCalled()
  })

  it("Imprimir llama a onPrint", () => {
    const { onPrint } = setup()
    fireEvent.click(screen.getByRole("button", { name: /imprimir/i }))
    expect(onPrint).toHaveBeenCalled()
  })

  it("Nueva venta llama a onClose", () => {
    const { onClose } = setup()
    fireEvent.click(screen.getByRole("button", { name: /nueva venta/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("Enter cierra el overlay (Nueva venta) pasado el período de gracia", () => {
    const { onClose } = setup()
    act(() => { vi.advanceTimersByTime(600) })
    fireEvent.keyDown(document.body, { key: "Enter" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("el foco entra al diálogo y Tab no se va a la pantalla de atrás", () => {
    setup()
    const dialogo = screen.getByRole("dialog", { name: "Venta registrada" })
    expect(dialogo).toHaveFocus()
    screen.getByRole("button", { name: /nueva venta/i }).focus()
    fireEvent.keyDown(document.activeElement!, { key: "Tab" })
    expect(screen.getByRole("button", { name: /imprimir/i })).toHaveFocus()
  })

  it("Enter dentro de un input no cierra el overlay", () => {
    const { onClose } = setup({ venta: { ...VENTA, clienteTelefono: null } })
    act(() => { vi.advanceTimersByTime(600) })
    fireEvent.click(screen.getByRole("button", { name: /enviar/i }))
    const input = screen.getByPlaceholderText(/teléfono/i)
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onClose).not.toHaveBeenCalled()
  })

  it("ignora Enter durante los primeros 500 ms (doble Enter del cobro / lector)", () => {
    const { onClose } = setup()
    act(() => { vi.advanceTimersByTime(300) })
    fireEvent.keyDown(document.body, { key: "Enter" })
    expect(onClose).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(300) })
    fireEvent.keyDown(document.body, { key: "Enter" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("ignora Enter dentro de otro diálogo o de un popper de Radix", () => {
    const { onClose } = setup()
    act(() => { vi.advanceTimersByTime(600) })
    const otro = document.createElement("div")
    otro.setAttribute("role", "dialog")
    const hijo = document.createElement("span")
    otro.appendChild(hijo)
    document.body.appendChild(otro)
    fireEvent.keyDown(hijo, { key: "Enter" })
    const popper = document.createElement("div")
    popper.setAttribute("data-radix-popper-content-wrapper", "")
    const hijo2 = document.createElement("span")
    popper.appendChild(hijo2)
    document.body.appendChild(popper)
    fireEvent.keyDown(hijo2, { key: "Enter" })
    expect(onClose).not.toHaveBeenCalled()
    otro.remove()
    popper.remove()
  })
})

describe("PosVentaExito — pagos y saldo", () => {
  it("venta fiada sin pagos: no inventa un pago por el total", () => {
    setup({ venta: { ...VENTA, pagos: [], metodoPago: "CUENTA_CORRIENTE", saldoPendiente: 1500 } })
    expect(detalle().queryByText("Cta. Cte.")).not.toBeInTheDocument()
    expect(detalle().getByText("Saldo pendiente")).toBeInTheDocument()
  })

  it("sin pagos y sin saldo pendiente cae al método de la cabecera", () => {
    setup({ venta: { ...VENTA, pagos: [], saldoPendiente: 0 } })
    expect(detalle().getByText("Efectivo")).toBeInTheDocument()
  })

  it("muestra una línea de subtotal cuando el total no es la suma de los ítems", () => {
    setup({ venta: { ...VENTA, subtotal: 1500, total: 1650 } })
    expect(detalle().getByText("Subtotal")).toBeInTheDocument()
  })

  it("IVA aditivo con varias tasas: el IVA va en sus filas y no también en recargos", () => {
    setup({
      venta: {
        ...VENTA,
        subtotal: 15000,
        total: 17625,
        ivaRegimen: "ADITIVO",
        ivaPorTasa: [
          { tasa: 21, base: 10000, neto: 10000, iva: 2100 },
          { tasa: 10.5, base: 5000, neto: 5000, iva: 525 },
        ],
        pagos: [{ metodoPago: "EFECTIVO", monto: 17625 }],
      },
    })
    expect(detalle().getByText("IVA (21%)")).toBeInTheDocument()
    expect(detalle().getByText("IVA (10,5%)")).toBeInTheDocument()
    expect(detalle().queryByText("Recargos y ajustes")).not.toBeInTheDocument()
  })

  it("IVA aditivo con varias tasas y un recargo real: recargos muestra solo el recargo", () => {
    setup({
      venta: {
        ...VENTA,
        subtotal: 15000,
        total: 17725,
        ivaRegimen: "ADITIVO",
        ivaPorTasa: [
          { tasa: 21, base: 10000, neto: 10000, iva: 2100 },
          { tasa: 10.5, base: 5000, neto: 5000, iva: 525 },
        ],
        pagos: [{ metodoPago: "EFECTIVO", monto: 17725 }],
      },
    })
    expect(detalle().getByText("Recargos y ajustes").nextSibling?.textContent).toBe("+$100")
  })
})

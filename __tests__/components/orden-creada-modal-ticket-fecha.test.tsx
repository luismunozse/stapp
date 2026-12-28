/**
 * El ticket térmico de "Orden creada" imprimía la entrega un día antes: el formulario manda la fecha
 * como "2026-12-30" y `new Date()` la toma como medianoche UTC, que en Argentina es el 29 a la noche.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import { formatDateValue } from "@/lib/timezone"
import { OrdenCreadaModal } from "@/components/ordenes/orden-creada-modal"

const TZ = "America/Argentina/Buenos_Aires"
const ordenDelTicket = vi.fn()

vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => k,
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    formatDate: (d: string) => d,
    timezone: "America/Argentina/Buenos_Aires",
    pais: "AR",
    ordenFormatoPapel: "A4",
  }),
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ showError: vi.fn() }) }))
vi.mock("@/components/ordenes/print-label", () => ({ printDeviceLabel: vi.fn() }))
vi.mock("@/components/ordenes/thermal-print-orden", () => ({
  ThermalPrintOrden: ({ orden }: { orden: unknown }) => {
    ordenDelTicket(orden)
    return <div />
  },
}))
vi.mock("@/components/icons/whatsapp-icon", () => ({ WhatsAppIcon: () => <span /> }))

const ORDEN = {
  id: "ord-9",
  numeroOrden: 9,
  dispositivo: "iPhone 13",
  problemaReportado: "No enciende",
  cliente: { nombre: "Ana Pérez", telefono: "1122334455" },
}

const fechaEnElTicket = (fechaPrometida: string | null) => {
  render(<OrdenCreadaModal open onClose={() => {}} orden={{ ...ORDEN, fechaPrometida }} />)
  return ordenDelTicket.mock.lastCall![0].fechaPrometida as Date | null
}

beforeEach(() => {
  ordenDelTicket.mockClear()
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => null })))
})

// Mismo cierre que orden-creada-modal-papel: el foco de Radix vuelve en un setTimeout(0).
afterEach(async () => {
  cleanup()
  await new Promise((resolve) => setTimeout(resolve, 0))
})

describe("OrdenCreadaModal: fecha de entrega en el ticket", () => {
  it("imprime el mismo día que se cargó", () => {
    expect(formatDateValue(fechaEnElTicket("2026-12-30"), TZ)).toBe("30/12/2026")
  })

  it("sin fecha prometida no inventa ninguna", () => {
    expect(fechaEnElTicket(null)).toBeNull()
  })
})

describe("OrdenCreadaModal: servicios en el ticket", () => {
  it("le pasa los servicios cargados con la orden, para detallar el presupuesto", () => {
    const servicios = [{ nombre: "Mantenimiento mensual", cantidad: 2 }]
    render(<OrdenCreadaModal open onClose={() => {}} orden={{ ...ORDEN, servicios }} />)
    expect(ordenDelTicket.mock.lastCall![0].servicios).toEqual(servicios)
  })
})

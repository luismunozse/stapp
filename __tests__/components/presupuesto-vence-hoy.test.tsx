/**
 * Un presupuesto que vence hoy se puede aprobar hasta que termine el día del taller. El seguimiento
 * lo daba por vencido a las 9 de la mañana, y el enlace del presupuesto no: decían cosas distintas.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => null }))

import { CotizacionApproval } from "@/components/seguimiento/cotizacion-approval"
import { presupuestoVencido } from "@/lib/cotizaciones/vencimiento"

const ZONA = "America/Argentina/Buenos_Aires"
// Así se guarda "vence el 27/12": al mediodía UTC, las 9 de la mañana en la Argentina.
const VENCE = "2026-12-27T12:00:00.000Z"

const cotizacion = {
  id: "cot-1", numeroCotizacion: "P-1", estado: "ENVIADA", fechaVencimiento: VENCE, notas: null, subtotal: 1000, iva: 0, total: 1000,
  createdAt: "2026-12-01T12:00:00Z", publicToken: "tok", firmaAprobacion: null, firmaMime: null, fechaAprobacion: null,
  items: [{ id: "i1", descripcion: "Pantalla", cantidad: 1, precioUnitario: 1000, subtotal: 1000 }],
}

describe("Presupuesto que vence hoy", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }))
  afterEach(() => vi.useRealTimers())

  it.each([
    ["a la tarde del mismo día sigue vigente", "2026-12-27T20:00:00Z", false],
    ["un minuto antes de medianoche sigue vigente", "2026-12-28T02:59:00Z", false],
    ["pasada la medianoche está vencido", "2026-12-28T03:01:00Z", true],
  ])("%s", (_caso, ahora, vencido) => {
    expect(presupuestoVencido(VENCE, ZONA, new Date(ahora))).toBe(vencido)
  })

  it("sin fecha de vencimiento nunca vence", () => {
    expect(presupuestoVencido(null, ZONA)).toBe(false)
  })

  it("el seguimiento deja aprobarlo a la tarde", () => {
    vi.setSystemTime(new Date("2026-12-27T20:00:00Z"))
    render(<CotizacionApproval token="tok" cotizacion={cotizacion} dispositivo="iPhone" zonaHoraria={ZONA} />)
    expect(screen.getByRole("button", { name: /Aprobar/ })).toBeInTheDocument()
  })

  it("al día siguiente ya no", () => {
    vi.setSystemTime(new Date("2026-12-28T12:00:00Z"))
    render(<CotizacionApproval token="tok" cotizacion={cotizacion} dispositivo="iPhone" zonaHoraria={ZONA} />)
    expect(screen.queryByRole("button", { name: /Aprobar/ })).not.toBeInTheDocument()
  })
})

import { describe, it, expect, vi, beforeEach } from "vitest"
import { cleanup, render, screen, fireEvent } from "@testing-library/react"

let ingresosSoloServicios = false
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) =>
    ({ equipo: "Equipo", equipoPlural: "Equipos", serie: "Número de serie" } as Record<string, string>)[k] ?? k,
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, currency: "ARS", ingresosSoloServicios }),
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn() }) }))

import { ResumenIngresos } from "@/components/reportes-avanzados/resumen-ingresos"
import { ItemRow } from "@/components/cotizaciones/item-row"

const BASE = {
  resumen: { totalIngresos: 2500, totalServicios: 2200, totalVentas: 300, cantidadServicios: 3, cantidadVentas: 1 },
  porMes: [], porMetodoPago: [], porDispositivo: [], periodo: { desde: "", hasta: "", meses: 1 },
}
const SOLO = { servicios: 2100, repuestosCobrados: 400, porMes: [], gananciaRepuestos: 150, costoRepuestos: 200, repuestosSinCosto: 2 }

async function montar(extra = {}) {
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...BASE, ...extra }) }) as any
  render(<ResumenIngresos desde="2026-10-01" hasta="2026-10-31" />)
  await screen.findByText("Ingresos por mes")
}

describe("ResumenIngresos", () => {
  beforeEach(() => {
    global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as any
  })

  it("apagada: las tarjetas de siempre", async () => {
    await montar()
    expect(screen.getByText("Total de ingresos")).toBeInTheDocument()
    expect(screen.queryByText("Ingresos por servicios")).not.toBeInTheDocument()
  })

  it("avisa cuánto descontó en notas de crédito y devoluciones, y nada si no hubo", async () => {
    await montar({ resumen: { ...BASE.resumen, totalNotasCredito: 600 } })
    expect(screen.getByText(/ya descuenta \$600 en notas de crédito y devoluciones/)).toBeInTheDocument()
    cleanup()
    await montar()
    expect(screen.queryByText(/ya descuenta/)).not.toBeInTheDocument()
  })

  it("encendida: servicios primero, ganancia aparte, repuestos cobrados y aviso de costos", async () => {
    await montar({ soloServicios: SOLO })
    expect(screen.getByText("$2100")).toBeInTheDocument()
    expect(screen.getByText("Ganancia en repuestos")).toBeInTheDocument()
    expect(screen.getByText("$150")).toBeInTheDocument()
    expect(screen.getByText("Repuestos cobrados: $400")).toBeInTheDocument()
    expect(screen.queryByText("Sin clasificar")).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Hay 2 repuestos cobrados sin costo cargado")
    expect(screen.queryByText("Total de ingresos")).not.toBeInTheDocument()
  })

  it("sin los datos de costo (vendedor) no muestra ganancia ni aviso", async () => {
    const { gananciaRepuestos: _g, costoRepuestos: _c, repuestosSinCosto: _r, ...sinCosto } = SOLO
    await montar({ soloServicios: sinCosto })
    expect(screen.getByText("Repuestos cobrados")).toBeInTheDocument()
    expect(screen.queryByText("Ganancia en repuestos")).not.toBeInTheDocument()
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
  })
})

describe("ItemRow: marcar servicio o repuesto", () => {
  const montarFila = (item = {}) => {
    const onUpdate = vi.fn()
    render(<ItemRow item={{ descripcion: "Cambio de embrague", cantidad: 1, precioUnitario: 10, ...item }} index={0} onUpdate={onUpdate} onRemove={() => {}} />)
    return onUpdate
  }

  it("apagada no aparece", () => {
    ingresosSoloServicios = false
    montarFila()
    expect(screen.queryByRole("group", { name: "Servicio o repuesto" })).not.toBeInTheDocument()
  })

  it("encendida: marca el renglón", () => {
    ingresosSoloServicios = true
    const onUpdate = montarFila()
    fireEvent.click(screen.getAllByRole("button", { name: "Repuesto" })[0])
    expect(onUpdate).toHaveBeenCalledWith(0, "clase", "REPUESTO")
  })

  it("mano de obra suelta ya sale como servicio", () => {
    ingresosSoloServicios = true
    montarFila({ descripcion: "Mano de obra" })
    expect(screen.getAllByRole("button", { name: "Servicio" })[0]).toHaveAttribute("aria-pressed", "true")
  })
})

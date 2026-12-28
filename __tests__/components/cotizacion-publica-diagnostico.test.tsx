/** El enlace del presupuesto de una orden no mostraba el diagnóstico del técnico (2026-12-28). */
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => null }))

import { CotizacionPublica } from "@/components/cotizaciones/cotizacion-publica"

const base = {
  id: "c1", numeroCotizacion: "P-12", estado: "ENVIADA", tipo: "ORDEN", fechaVencimiento: null, notas: null, subtotal: 1000, iva: 0,
  total: 1000, createdAt: "2026-12-20T12:00:00Z", firmaAprobacion: null, firmaMime: null, fechaAprobacion: null, moneda: "ARS",
  zonaHoraria: "America/Argentina/Buenos_Aires", cliente: { nombre: "Ana" },
  orden: { numeroOrden: 57, dispositivo: "iPhone 13", tipoDispositivo: "CELULAR", problemaReportado: "Pantalla rota" },
  organizacion: { nombre: "Taller", telefono: null, direccion: null, logoUrl: null },
  items: [{ id: "i1", descripcion: "Pantalla", cantidad: 1, precioUnitario: 1000, subtotal: 1000 }],
}
const mostrar = async (extra: object) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ...base, ...extra }) }))
  render(<CotizacionPublica token="tok" />)
  await screen.findByText("Detalle del presupuesto")
}

describe("Presupuesto del cliente: diagnóstico", () => {
  it("muestra el de la orden", async () => {
    await mostrar({ diagnosticoOrden: "Display roto, hay que cambiarlo" })
    expect(screen.getByText("Diagnóstico")).toBeInTheDocument()
    expect(screen.getByText("Display roto, hay que cambiarlo")).toBeInTheDocument()
  })

  it("si el presupuesto tiene un dictamen propio, muestra ese", async () => {
    await mostrar({ diagnosticoTecnico: "Placa sulfatada", diagnosticoOrden: null })
    expect(screen.getByText("Placa sulfatada")).toBeInTheDocument()
  })

  it("sin diagnóstico no deja el título vacío", async () => {
    await mostrar({ diagnosticoOrden: null })
    expect(screen.queryByText("Diagnóstico")).not.toBeInTheDocument()
  })
})

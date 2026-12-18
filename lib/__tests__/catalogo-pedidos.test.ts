import { describe, it, expect } from "vitest"
import { entraEnFiltro, estadoPedido, listaItemsMensaje, textoVencimiento, tienePrecioPendiente, venceReserva } from "@/lib/catalogo/pedidos"

const ahora = new Date("2026-12-16T12:00:00Z")
const hace = (h: number) => new Date(ahora.getTime() - h * 3600_000).toISOString()

describe("estadoPedido", () => {
  it("ENVIADA dentro de la reserva es nuevo; pasada, vencido", () => {
    expect(estadoPedido({ estado: "ENVIADA", created_at: hace(10), venta_id: null }, { reservaHoras: 48, ahora })).toBe("nuevo")
    expect(estadoPedido({ estado: "ENVIADA", created_at: hace(49), venta_id: null }, { reservaHoras: 48, ahora })).toBe("vencido")
    expect(estadoPedido({ estado: "ENVIADA", created_at: hace(3), venta_id: null }, { reservaHoras: 2, ahora })).toBe("vencido")
  })

  it("ACEPTADA es confirmado y no vence", () => {
    expect(estadoPedido({ estado: "ACEPTADA", created_at: hace(500), venta_id: null }, { reservaHoras: 48, ahora })).toBe("confirmado")
  })

  it("con venta vigente es cobrado; si la venta se anuló vuelve a su estado", () => {
    const p = { estado: "ACEPTADA", created_at: hace(5), venta_id: "v1" }
    expect(estadoPedido(p, { reservaHoras: 48, ahora })).toBe("cobrado")
    expect(estadoPedido(p, { reservaHoras: 48, ventaAnulada: true, ahora })).toBe("confirmado")
  })

  it("RECHAZADA es cancelado", () => {
    expect(estadoPedido({ estado: "RECHAZADA", created_at: hace(5), venta_id: null }, { reservaHoras: 48, ahora })).toBe("cancelado")
  })
})

describe("filtros y textos", () => {
  it("por atender = nuevo y confirmado; los vencidos van aparte", () => {
    const estados = ["nuevo", "vencido", "confirmado", "cobrado", "cancelado"]
    expect(estados.filter((e) => entraEnFiltro(e as any, "pendientes"))).toEqual(["nuevo", "confirmado"])
    expect(estados.filter((e) => entraEnFiltro(e as any, "vencidos"))).toEqual(["vencido"])
    expect(entraEnFiltro("cobrado", "cobrados")).toBe(true)
    expect(entraEnFiltro("cancelado", "cancelados")).toBe(true)
  })

  it("detecta productos sin precio", () => {
    expect(tienePrecioPendiente([{ precioUnitario: 750 }])).toBe(false)
    expect(tienePrecioPendiente([{ precioUnitario: 750 }, { precioUnitario: 0 }])).toBe(true)
  })

  it("texto del vencimiento", () => {
    const vence = venceReserva(hace(0), 5)
    expect(textoVencimiento(vence, ahora)).toBe("vence en 5 h")
    expect(textoVencimiento(new Date(ahora.getTime() + 30 * 60_000), ahora)).toBe("vence en 30 min")
    expect(textoVencimiento(new Date(ahora.getTime() - 1000), ahora)).toBe("venció")
  })

  it("lista de ítems del mensaje, cortada", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ cantidad: 1, descripcion: `Item ${i + 1}` }))
    const texto = listaItemsMensaje(items, 3)
    expect(texto).toBe("• 1× Item 1\n• 1× Item 2\n• 1× Item 3\n...y 7 más")
  })
})

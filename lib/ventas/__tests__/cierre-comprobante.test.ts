import { describe, it, expect } from "vitest"
import { cierreComprobante, type VentaParaCierre } from "@/lib/ventas/cierre-comprobante"

const venta = (extra: Partial<VentaParaCierre> = {}): VentaParaCierre => ({
  subtotal: 10000,
  descuento: 0,
  total: 10000,
  metodoPago: "EFECTIVO",
  estado: "COMPLETADA",
  pagos: [{ metodoPago: "EFECTIVO", monto: 10000 }],
  saldoPendiente: 0,
  ...extra,
})

/** Lo impreso antes del total tiene que dar el total. */
const suma = (c: ReturnType<typeof cierreComprobante>) =>
  Math.round(c.sumas.reduce((s, f) => s + f.monto, 0) * 100) / 100

describe("cierreComprobante", () => {
  it("una venta pagada con un solo medio dice el medio y no detalla pagos ni saldo", () => {
    const c = cierreComprobante(venta())
    expect(c.pago).toBe("Efectivo")
    expect(c.pagos).toEqual([])
    expect(c.saldo).toBeNull()
    expect(c.sumas).toEqual([{ label: "Subtotal", monto: 10000 }])
  })

  it("los medios de pago salen con su nombre, no con el código de la base", () => {
    expect(cierreComprobante(venta({ metodoPago: "TARJETA_DEBITO", pagos: [] })).pago).toBe("T. Débito")
    expect(cierreComprobante(venta({ metodoPago: "MERCADOPAGO", pagos: [] })).pago).toBe("MercadoPago")
  })

  it("con pago parcial muestra lo pagado y lo que falta", () => {
    const c = cierreComprobante(venta({ pagos: [{ metodoPago: "EFECTIVO", monto: 4000 }], saldoPendiente: 6000 }))
    expect(c.pago).toBe("Parcial")
    expect(c.pagos).toEqual([{ label: "Pagado (Efectivo)", monto: 4000 }])
    expect(c.saldo).toBe(6000)
  })

  it("una venta fiada no dice que se pagó en efectivo", () => {
    const c = cierreComprobante(venta({ pagos: [], saldoPendiente: 10000 }))
    expect(c.pago).toBe("Pendiente")
    expect(c.pagos).toEqual([])
    expect(c.saldo).toBe(10000)
  })

  it("con varios medios los lista", () => {
    const c = cierreComprobante(
      venta({
        pagos: [
          { metodoPago: "EFECTIVO", monto: 4000 },
          { metodoPago: "TRANSFERENCIA", monto: 6000 },
        ],
      })
    )
    expect(c.pago).toBe("Varios medios")
    expect(c.pagos.map((p) => p.label)).toEqual(["Pagado (Efectivo)", "Pagado (Transferencia)"])
  })

  it("lo que una devolución descontó del saldo sale en su fila, para que la cuenta cierre", () => {
    const c = cierreComprobante(venta({ pagos: [{ metodoPago: "EFECTIVO", monto: 4000 }], saldoPendiente: 5000 }))
    expect(c.pagos).toEqual([
      { label: "Pagado (Efectivo)", monto: 4000 },
      { label: "Descontado por devolución", monto: 1000 },
    ])
  })

  it("con IVA que se suma, el subtotal más el IVA da el total", () => {
    const c = cierreComprobante(
      venta({
        total: 12100,
        ivaRegimen: "ADITIVO",
        ivaTasa: 21,
        ivaMonto: 2100,
        ivaPorTasa: [{ tasa: 21, base: 10000, neto: 10000, iva: 2100 }],
        pagos: [{ metodoPago: "EFECTIVO", monto: 12100 }],
      })
    )
    expect(c.sumas).toEqual([
      { label: "Subtotal", monto: 10000 },
      { label: "IVA (21%)", monto: 2100 },
    ])
    expect(suma(c)).toBe(12100)
    expect(c.ivaIncluido).toEqual([])
  })

  it("con IVA incluido lo informa aparte y no lo suma", () => {
    const c = cierreComprobante(
      venta({
        ivaRegimen: "INCLUIDO",
        ivaTasa: 21,
        ivaMonto: 1735.54,
        ivaPorTasa: [{ tasa: 21, base: 10000, neto: 8264.46, iva: 1735.54 }],
      })
    )
    expect(suma(c)).toBe(10000)
    expect(c.ivaIncluido).toEqual([{ label: "IVA incluido (21%)", monto: 1735.54 }])
  })

  it("sin el desglose por tasa usa el IVA guardado en la venta", () => {
    const c = cierreComprobante(venta({ total: 11050, ivaRegimen: "ADITIVO", ivaTasa: 10.5, ivaMonto: 1050 }))
    expect(c.sumas[1]).toEqual({ label: "IVA (10,5%)", monto: 1050 })
  })

  it("descuento y redondeo llevan su signo", () => {
    const c = cierreComprobante(venta({ descuento: 500, redondeoMonto: -3, total: 9497 }))
    expect(c.sumas).toEqual([
      { label: "Subtotal", monto: 10000 },
      { label: "Descuento", monto: -500 },
      { label: "Redondeo", monto: -3 },
    ])
    expect(suma(c)).toBe(9497)
  })

  it("una venta anulada se marca y no reclama saldo", () => {
    const c = cierreComprobante(venta({ estado: "ANULADA", pagos: [], saldoPendiente: 10000 }))
    expect(c.anulada).toBe(true)
    expect(c.saldo).toBeNull()
    expect(c.pago).toBeNull()
  })
})

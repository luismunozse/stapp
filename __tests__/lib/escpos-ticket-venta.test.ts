// @vitest-environment node
import { describe, it, expect } from "vitest"
import { generateTicketCommands, type TicketData } from "@/lib/escpos"

// Los bytes del ticket son ASCII/CP858; para buscar texto alcanza con latin1.
function texto(data: TicketData): string {
  return Buffer.from(generateTicketCommands(data, 58)).toString("latin1")
}

const base: TicketData = {
  numeroVenta: 12,
  fecha: "01/10/2026 10:00",
  cliente: { nombre: "Ana" },
  vendedor: "Caja",
  items: [{ descripcion: "Mouse", cantidad: 1, precioUnitario: 1000, subtotal: 1000, diasGarantia: 0 }],
  subtotal: 1000,
  descuento: 0,
  total: 1210,
  metodoPago: "EFECTIVO",
}

const dosTasas = [
  { tasa: 21, base: 1000, neto: 826.45, iva: 173.55 },
  { tasa: 10.5, base: 500, neto: 452.49, iva: 47.51 },
]

describe("ticket térmico de venta", () => {
  it("INCLUIDO con dos tasas imprime una línea por tasa", () => {
    const t = texto({ ...base, ivaRegimen: "INCLUIDO", ivaTasa: 21, ivaMonto: 221.06, ivaPorTasa: dosTasas })
    expect(t).toContain("IVA incluido (21%):")
    expect(t).toContain("IVA incluido (10,5%):")
    expect(t).toContain("$173,55")
    expect(t).toContain("$47,51")
  })

  it("ADITIVO con dos tasas imprime una línea por tasa", () => {
    const t = texto({ ...base, ivaRegimen: "ADITIVO", ivaTasa: 21, ivaMonto: 221.06, ivaPorTasa: dosTasas })
    expect(t).toContain("IVA (21%):")
    expect(t).toContain("IVA (10,5%):")
  })

  it("con una sola tasa los bytes son idénticos a los de hoy", () => {
    const sin = texto({ ...base, ivaRegimen: "ADITIVO", ivaTasa: 21, ivaMonto: 210 })
    const con = texto({ ...base, ivaRegimen: "ADITIVO", ivaTasa: 21, ivaMonto: 210, ivaPorTasa: [dosTasas[0]] })
    expect(con).toBe(sin)
    expect(texto({ ...base, ivaRegimen: "ADITIVO", ivaTasa: 21, ivaMonto: 210, ivaPorTasa: null })).toBe(sin)
  })

  it("una sola tasa distinta de la del negocio rotula con la tasa del grupo", () => {
    const unaDiez = [{ tasa: 10.5, base: 1000, neto: 1000, iva: 105 }]
    const ad = texto({ ...base, total: 1105, ivaRegimen: "ADITIVO", ivaTasa: 21, ivaMonto: 105, ivaPorTasa: unaDiez })
    expect(ad).toContain("IVA (10,5%):")
    expect(ad).not.toContain("IVA (21%)")
    const inc = texto({ ...base, ivaRegimen: "INCLUIDO", ivaTasa: 21, ivaMonto: 95.02, ivaPorTasa: unaDiez })
    expect(inc).toContain("IVA incluido (10,5%):")
    expect(inc).not.toContain("(21%)")
  })

  it("con IVA aditivo muestra la línea de IVA para que el total cierre", () => {
    const t = texto({ ...base, ivaRegimen: "ADITIVO", ivaTasa: 21, ivaMonto: 210 })
    expect(t).toContain("IVA (21%):")
    expect(t).toContain("$210")
  })

  it("una venta fiada dice cuenta corriente y el saldo pendiente", () => {
    const t = texto({ ...base, total: 1000, metodoPago: "CUENTA_CORRIENTE", saldoPendiente: 1000 })
    expect(t).toContain("Cta. Cte.")
    expect(t).toContain("Saldo pendiente:")
  })

  it("con varios pagos los lista", () => {
    const t = texto({
      ...base,
      total: 1000,
      pagos: [
        { metodoPago: "EFECTIVO", monto: 400 },
        { metodoPago: "TARJETA_DEBITO", monto: 600 },
      ],
    })
    expect(t).toContain("Pagos:")
    // "T. Débito": la é sale como su byte de CP858 (0x82).
    expect(t).toContain("T. D\x82bito")
    expect(t).toContain("$600")
  })
})

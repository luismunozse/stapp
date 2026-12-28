// @vitest-environment node
/**
 * Comprobante de venta (hoja A4 y ticket). La ruta no le pasaba al PDF ni los pagos, ni el saldo,
 * ni el IVA, ni el estado: una venta fiada decía "TOTAL $10.000 / Pago: Efectivo", el IVA que se
 * suma no aparecía y una venta anulada salía como válida.
 *
 * Se prueba la ruta con el PDF de verdad: importa lo que lee el cliente, no los campos.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockAuthSuccess, mockSupabaseFrom, createGetRequest } from "./helpers"
import { extractPdfTextPositions } from "../lib/pdf-text-helper"
import { expectNoClippingNoOverlap } from "../lib/pdf-geometry-helper"

vi.mock("@/lib/telefono-cliente", () => ({ puedeVerTelefonoClientes: vi.fn().mockResolvedValue(true) }))

import { GET } from "@/app/api/ventas/[id]/pdf/route"

const VENTA = {
  id: "v-1",
  numero_venta: 42,
  created_at: "2026-12-20T15:00:00.000Z",
  cliente_nombre: "Laura Fernández",
  cliente_telefono: "1155551234",
  users: { id: "u-1", nombre: "Carlos Ruiz" },
  subtotal: "10000",
  descuento: "0",
  total: "10000",
  metodo_pago: "EFECTIVO",
  estado: "COMPLETADA",
  estado_pago: "PAGADO",
  monto_abonado: "10000",
  iva_regimen: null,
  iva_tasa: null,
  iva_neto: null,
  iva_monto: null,
  redondeo_monto: null,
  items_venta: [
    { id: "i-1", descripcion: "Pantalla iPhone 13", cantidad: 1, precio_unitario: "10000", subtotal: "10000", dias_garantia: 90, iva_tasa: null },
  ],
  pagos_venta: [{ id: "p-1", monto: "10000", metodo_pago: "EFECTIVO", fecha: "2026-12-20T15:00:00.000Z" }],
  devoluciones_venta: [],
  organizations: { nombre: "Taller", moneda: "ARS", zona_horaria: "America/Argentina/Buenos_Aires" },
}

const FORMATOS = [
  { nombre: "A4", query: "", hoja: [595, 842] as [number, number] | null },
  { nombre: "ticket de 58 mm", query: "?format=ticket&width=58", hoja: null },
  { nombre: "ticket de 80 mm", query: "?format=ticket&width=80", hoja: null },
]

async function texto(query: string, hoja: [number, number] | null, cambios: Record<string, unknown> = {}) {
  mockSupabaseFrom({ ventas: createChainMock({ ...VENTA, ...cambios }, null) })
  const req = createGetRequest(`http://localhost:3000/api/ventas/v-1/pdf${query}`)
  const res = await GET(req, { params: Promise.resolve({ id: "v-1" }) })
  expect(res.status).toBe(200)
  const runs = await extractPdfTextPositions(Buffer.from(await res.arrayBuffer()))
  if (hoja) expectNoClippingNoOverlap(runs.filter((r) => r.page === 0), hoja)
  // Nada por debajo del borde de la hoja: el alto del ticket se calcula a mano.
  expect(Math.min(...runs.map((r) => r.y))).toBeGreaterThan(0)
  return runs.map((r) => r.text).join(" ").replace(/\s+/g, " ")
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess()
})

describe.each(FORMATOS)("comprobante de venta — $nombre", ({ query, hoja }) => {
  const pdf = (cambios?: Record<string, unknown>) => texto(query, hoja, cambios)

  it("pagada con un medio: dice el medio y no habla de saldo", async () => {
    const t = await pdf()
    expect(t).toContain("Efectivo")
    expect(t).not.toMatch(/saldo pendiente/i)
    expect(t).not.toMatch(/anulada/i)
  })

  it("con pago parcial muestra lo pagado y el saldo", async () => {
    const t = await pdf({ monto_abonado: "4000", pagos_venta: [{ ...VENTA.pagos_venta[0], monto: "4000" }] })
    expect(t).toMatch(/Pagado \(Efectivo\):? \$ ?4\.000,00/)
    expect(t).toMatch(/saldo pendiente:? \$ ?6\.000,00/i)
  })

  it("fiada entera: no dice que se pagó en efectivo", async () => {
    const t = await pdf({ monto_abonado: "0", pagos_venta: [] })
    expect(t).not.toContain("Efectivo")
    expect(t).toMatch(/saldo pendiente:? \$ ?10\.000,00/i)
  })

  it("muestra el IVA que se suma al total", async () => {
    const t = await pdf({
      total: "12100", monto_abonado: "12100", iva_regimen: "ADITIVO", iva_tasa: "21", iva_neto: "10000", iva_monto: "2100",
      pagos_venta: [{ ...VENTA.pagos_venta[0], monto: "12100" }],
    })
    expect(t).toMatch(/IVA \(21%\):? \$ ?2\.100,00/)
  })

  it("informa el IVA incluido", async () => {
    const t = await pdf({ iva_regimen: "INCLUIDO", iva_tasa: "21", iva_neto: "8264.46", iva_monto: "1735.54" })
    expect(t).toMatch(/IVA incluido \(21%\):? \$ ?1\.735,54/)
  })

  it("una venta anulada lo dice y no reclama saldo", async () => {
    const t = await pdf({ estado: "ANULADA", monto_abonado: "0", pagos_venta: [] })
    expect(t).toMatch(/venta anulada/i)
    expect(t).not.toMatch(/saldo pendiente/i)
  })

  it("el medio de pago sale con su nombre y no con el código de la base", async () => {
    const t = await pdf({ metodo_pago: "TARJETA_DEBITO", pagos_venta: [{ ...VENTA.pagos_venta[0], metodo_pago: "TARJETA_DEBITO" }] })
    expect(t).toContain("T. Débito")
    expect(t).not.toContain("TARJETA_DEBITO")
  })
})

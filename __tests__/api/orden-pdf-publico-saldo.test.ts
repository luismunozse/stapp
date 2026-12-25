// @vitest-environment node
/**
 * Saldo en el PDF que recibe el cliente (el enlace de WhatsApp y el botón "Comprobante" del
 * seguimiento). La ruta pública no le pasaba al PDF ni el costo final ni lo cobrado, así que una
 * orden entregada y pagada le decía al cliente "SALDO ESTIMADO" con el presupuesto entero.
 *
 * Se prueba la ruta con el PDF de verdad: importa lo que lee el cliente, no los campos.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom, createGetRequest } from "./helpers"
import { extractPdfTextPositions } from "../lib/pdf-text-helper"
import { expectNoClippingNoOverlap } from "../lib/pdf-geometry-helper"

vi.mock("@/lib/terminologia-server", () => ({ getTerminologia: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/ordenes/danos-server", () => ({ listarDanosOrden: vi.fn().mockResolvedValue(null) }))
vi.mock("@/lib/ordenes/avances-server", () => ({ cargarAvancesVisibles: vi.fn().mockResolvedValue([]) }))

import { GET } from "@/app/api/public/ordenes/[token]/pdf/route"

const TOKEN = "a".repeat(32)
const ORDEN = {
  id: "ord-1",
  numero_orden: 79,
  codigo_orden: "CEL079",
  organization_id: "org-1",
  dispositivo: "Galaxy S22",
  tipo_dispositivo: "CELULAR",
  problema_reportado: "Pantalla rota",
  fecha_ingreso: "2026-09-13T15:00:00.000Z",
  estado: "ENTREGADO",
  fecha_entrega: "2026-10-23T15:00:00.000Z",
  public_token: TOKEN,
  public_token_expires_at: null,
  presupuesto: 50000,
  costo_final: 50000,
  total_cobrado: 50000,
  descuento_cobro: 0,
  motivo_sin_cobro: null,
  sena: null,
  notas_credito: [],
  clientes: { nombre: "Ana", telefono: "1122334455", email: null, direccion: null },
  organizations: { nombre: "Taller", moneda: "ARS" },
}

async function runsDe(cambios: Record<string, unknown> = {}) {
  mockSupabaseFrom({
    ordenes_servicio: createChainMock({ ...ORDEN, ...cambios }, null),
    checklist_recepcion: createChainMock(null, null),
    fotos_orden: createChainMock([], null),
    orden_tiempos_estado: createChainMock([], null),
  })
  const res = await GET(createGetRequest(), { params: Promise.resolve({ token: TOKEN }) })
  expect(res.status).toBe(200)
  const runs = await extractPdfTextPositions(Buffer.from(await res.arrayBuffer()))
  expectNoClippingNoOverlap(runs.filter((r) => r.page === 0), [595, 842])
  return runs
}

async function pdf(cambios: Record<string, unknown> = {}) {
  return (await runsDe(cambios)).map((r) => r.text).join(" ").replace(/\s+/g, " ")
}

beforeEach(() => vi.clearAllMocks())

describe("PDF público de una orden entregada", () => {
  it("pagada: dice que está pagada y no le muestra saldo al cliente", async () => {
    const t = await pdf()
    expect(t).toContain("TOTAL FINAL")
    expect(t).toMatch(/SALDO \$ ?0,00 — PAGADO/)
    expect(t).not.toContain("SALDO ESTIMADO")
  })

  it("con un pago parcial muestra lo que falta, contando el descuento", async () => {
    const t = await pdf({ costo_final: 80000, descuento_cobro: 5000, total_cobrado: 45000 })
    expect(t).toMatch(/SALDO \$ ?30\.000,00/)
    expect(t).not.toContain("PAGADO")
    // La cuenta cierra a la vista: 80.000 - 5.000 - 45.000 = 30.000.
    expect(t).toMatch(/TOTAL FINAL \$ ?80\.000,00 Descuento -\$ ?5\.000,00 Pagado -\$ ?45\.000,00 SALDO/)
  })

  it("una nota de crédito activa baja el saldo y una anulada no, igual que en el seguimiento", async () => {
    const t = await pdf({
      total_cobrado: 30000,
      notas_credito: [{ monto_aplicado_deuda: 15000, anulada: false }, { monto_aplicado_deuda: 5000, anulada: true }],
    })
    expect(t).toMatch(/SALDO \$ ?5\.000,00/)
  })

  it.each(["CORTESIA", "CLIENTE_DESISTIO", "NO_REPARABLE"])("sin cobro (%s): lo dice en lugar de un saldo", async (motivo) => {
    const t = await pdf({ estado: "ENTREGADO_SIN_COBRO", motivo_sin_cobro: motivo, costo_final: null, total_cobrado: 0 })
    expect(t).toContain("SIN COBRO — ")
    expect(t).not.toContain("SALDO ESTIMADO")
  })

  it("no dice que no hubo trabajos ni muestra el detalle que esa copia deja afuera", async () => {
    const t = await pdf({ repuestos_orden: [{ nombre: "Módulo A03s", cantidad: 1, precio_venta_unitario: 76000 }] })
    expect(t).not.toContain("Sin trabajos registrados")
    expect(t).not.toContain("TRABAJO REALIZADO")
    expect(t).not.toContain("Módulo A03s")
    expect(t).not.toContain("76.000")
  })

  it("sin el detalle, los totales no quedan pegados al recuadro de arriba", async () => {
    const runs = await runsDe()
    const accesorios = runs.find((r) => r.text === "ACCESORIOS RECIBIDOS")!
    const primero = runs.find((r) => r.text === "Presupuesto estimado")!
    expect(accesorios.y - primero.y).toBeGreaterThanOrEqual(42)
  })
})

describe("PDF público de una orden sin entregar", () => {
  const SIN_ENTREGAR = { fecha_entrega: null }

  it("reparada y pagada por adelantado: muestra el total final y que está pagada", async () => {
    const t = await pdf({ ...SIN_ENTREGAR, estado: "REPARADO", costo_final: 62000, total_cobrado: 62000 })
    expect(t).toContain("TOTAL FINAL")
    expect(t).toMatch(/\$ ?0,00 — PAGADO/)
    expect(t).not.toContain("SALDO ESTIMADO")
    expect(t).not.toContain("50.000")
  })

  it("reparada con saldo: descuenta lo cobrado del total final", async () => {
    const t = await pdf({ ...SIN_ENTREGAR, estado: "REPARADO", costo_final: 62000, descuento_cobro: 2000, total_cobrado: 20000, sena: 20000 })
    expect(t).toContain("60.000,00")
    expect(t).toContain("40.000,00")
    expect(t).not.toContain("PAGADO")
  })

  it("en reparación: cuenta lo que ya pagó, pero no adelanta el costo final", async () => {
    const t = await pdf({ ...SIN_ENTREGAR, estado: "EN_REPARACION", costo_final: 91000, total_cobrado: 50000 })
    // "Estimado" y sin "— PAGADO": el total todavía puede subir.
    expect(t).toMatch(/PAGADO \$ ?50\.000,00/)
    expect(t).toMatch(/SALDO ESTIMADO/)
    expect(t).toMatch(/\$ ?0,00/)
    expect(t).not.toContain("— PAGADO")
    expect(t).not.toContain("91.000")
  })

  it("recién ingresada con seña: queda como siempre", async () => {
    const t = await pdf({ ...SIN_ENTREGAR, estado: "RECIBIDO", costo_final: null, total_cobrado: 10000, sena: 10000, metodo_pago_sena: "EFECTIVO" })
    expect(t).toContain("PRESUPUESTO ESTIMADO")
    expect(t).toContain("SEÑA ABONADA · EFECTIVO")
    expect(t).toMatch(/SALDO ESTIMADO/)
    expect(t).toContain("40.000,00")
  })

  it("con seña y todavía sin presupuesto no dice que está pagada", async () => {
    const t = await pdf({ ...SIN_ENTREGAR, estado: "EN_DIAGNOSTICO", presupuesto: null, costo_final: null, total_cobrado: 10000, sena: 10000 })
    expect(t).toContain("SEÑA ABONADA")
    expect(t).not.toContain("PAGADO")
  })

  it("sin presupuesto ni seña no agrega montos", async () => {
    const t = await pdf({ ...SIN_ENTREGAR, estado: "EN_REPARACION", presupuesto: null, costo_final: 91000, total_cobrado: 0 })
    expect(t).not.toMatch(/SALDO|TOTAL FINAL|\$/)
  })
})

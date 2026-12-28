// @vitest-environment node
/**
 * Saldo en la hoja que imprime el taller. Solo restaba la seña: con presupuesto $100.000, seña
 * $30.000 y otro pago de $50.000, la ficha decía $20.000 y la hoja impresa $70.000. El #882 lo
 * había corregido en el PDF que recibe el cliente; acá va la misma cuenta en las cuatro hojas.
 *
 * Se prueba la ruta con el PDF de verdad: importa lo que se lee en el papel.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, createGetRequest, mockAuthSuccess, mockSupabaseFrom } from "./helpers"
import { extractPdfTextPositions } from "../lib/pdf-text-helper"

vi.mock("@/lib/terminologia-server", () => ({ getTerminologia: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/ordenes/danos-server", () => ({ listarDanosOrden: vi.fn().mockResolvedValue(null) }))
vi.mock("@/lib/ordenes/avances-server", () => ({ cargarAvancesVisibles: vi.fn().mockResolvedValue([]) }))
vi.mock("@/lib/telefono-cliente", () => ({ puedeVerTelefonoClientes: vi.fn().mockResolvedValue(true) }))

import { GET } from "@/app/api/ordenes/[id]/pdf/route"

const ORDEN = {
  id: "ord-1",
  numero_orden: 79,
  codigo_orden: "CEL079",
  organization_id: "org-1",
  dispositivo: "Galaxy S22",
  tipo_dispositivo: "CELULAR",
  problema_reportado: "Pantalla rota",
  fecha_ingreso: "2026-09-13T15:00:00.000Z",
  fecha_entrega: null,
  estado: "EN_REPARACION",
  public_token: "a".repeat(32),
  presupuesto: 100000,
  costo_final: 100000,
  total_cobrado: 80000,
  descuento_cobro: 0,
  motivo_sin_cobro: null,
  sena: 30000,
  metodo_pago_sena: "EFECTIVO",
  notas_credito: [],
  repuestos_orden: [],
  servicios_orden: [],
  clientes: { nombre: "Ana", telefono: "1122334455" },
  organizations: { nombre: "Taller", moneda: "ARS" },
}

async function hoja(papel: string, cambios: Record<string, unknown> = {}) {
  mockSupabaseFrom({
    ordenes_servicio: createChainMock({ ...ORDEN, ...cambios }, null),
    checklist_recepcion: createChainMock(null, null),
    fotos_orden: createChainMock([], null),
    cobros_orden: createChainMock([], null),
    orden_tiempos_estado: createChainMock([], null),
  })
  const res = await GET(createGetRequest(`http://localhost:3000/api/ordenes/ord-1/pdf?papel=${papel}`), {
    params: Promise.resolve({ id: "ord-1" }),
  })
  expect(res.status).toBe(200)
  const runs = await extractPdfTextPositions(Buffer.from(await res.arrayBuffer()))
  return runs.map((r) => r.text).join(" ").replace(/\s+/g, " ")
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthSuccess()
})

describe.each(["A4", "A4X2", "A5", "A6"])("hoja del taller en %s, orden sin entregar", (papel) => {
  it("cuenta todo lo cobrado, no solo la seña", async () => {
    const t = await hoja(papel)
    expect(t).toMatch(/\$ ?20\.000,00/)
    expect(t).not.toMatch(/\$ ?70\.000,00/)
    expect(t).toMatch(/Pagado \$ ?80\.000,00|PAGADO.*\$ ?80\.000,00/)
  })

  it("con la seña como único pago queda como siempre", async () => {
    const t = await hoja(papel, { total_cobrado: 30000 })
    expect(t).toMatch(/seña abonada · efectivo/i)
    expect(t).toMatch(/saldo estimado/i)
    expect(t).toMatch(/\$ ?70\.000,00/)
  })

  it("reparada: parte del total final, con descuento y nota de crédito", async () => {
    const t = await hoja(papel, {
      estado: "REPARADO",
      costo_final: 120000,
      descuento_cobro: 10000,
      notas_credito: [{ monto_aplicado_deuda: 5000, anulada: false }, { monto_aplicado_deuda: 9000, anulada: true }],
    })
    // La fuente une "fi" en un solo signo y el lector de PDF lo devuelve como "f".
    expect(t).toMatch(/total fi?nal/i)
    // La cuenta cierra a la vista: 110.000 - 85.000 = 25.000.
    expect(t).toMatch(/\$ ?110\.000,00/)
    expect(t).toMatch(/pagado \+ nota de crédito/i)
    expect(t).toMatch(/\$ ?85\.000,00/)
    expect(t).toMatch(/\$ ?25\.000,00/)
    expect(t).not.toMatch(/saldo estimado/i)
  })

  it("reparada y pagada dice que está pagada", async () => {
    const t = await hoja(papel, { estado: "REPARADO", total_cobrado: 100000 })
    expect(t).toMatch(/\$ ?0,00 — PAGADO/)
  })

  describe("reparada sin presupuesto cargado: el precio se puso recién al terminar", () => {
    const SIN_PRESUPUESTO = { estado: "REPARADO", presupuesto: null, sena: null, metodo_pago_sena: null, costo_final: 65000 }

    it("muestra el total final, lo pagado y el saldo", async () => {
      const t = await hoja(papel, { ...SIN_PRESUPUESTO, total_cobrado: 20000 })
      expect(t).toMatch(/total fi?nal/i)
      expect(t).toMatch(/\$ ?65\.000,00/)
      expect(t).toMatch(/\$ ?20\.000,00/)
      expect(t).toMatch(/\$ ?45\.000,00/)
    })

    it("la copia del local no dice que el presupuesto es $ 0,00", async () => {
      const t = await hoja(papel, { ...SIN_PRESUPUESTO, total_cobrado: 20000 })
      expect(t).not.toMatch(/\$ ?0,00/)
    })

    it("sin pagos, debe el total", async () => {
      const t = await hoja(papel, { ...SIN_PRESUPUESTO, total_cobrado: 0 })
      expect(t).toMatch(/Saldo \$ ?65\.000,00|SALDO.*\$ ?65\.000,00/)
    })

    it("todavía en reparación no adelanta un precio que puede cambiar", async () => {
      const t = await hoja(papel, { ...SIN_PRESUPUESTO, estado: "EN_REPARACION", total_cobrado: 0 })
      expect(t).not.toMatch(/65\.000,00/)
    })
  })
})

describe.each(["A4", "A4X2", "A5", "A6"])("hoja del taller en %s, orden entregada", (papel) => {
  it("la nota de crédito baja el saldo y sale en su fila", async () => {
    const t = await hoja(papel, {
      estado: "ENTREGADO",
      fecha_entrega: "2026-10-23T15:00:00.000Z",
      notas_credito: [{ monto_aplicado_deuda: 5000, anulada: false }],
    })
    expect(t).toMatch(/Nota de crédito -\$ ?5\.000,00/)
    expect(t).toMatch(/SALDO \$ ?15\.000,00/)
  })
})

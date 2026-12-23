/**
 * El comprobante de entrega descartaba la garantía "ANULADA", un estado que el enum de la base no
 * tiene: la consulta entera fallaba (22P02), nadie miraba el error y el PDF salía sin garantía.
 * El mock de garantias contesta como la base cuando se filtra por un valor fuera del enum.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock } from "./helpers"

vi.mock("@/lib/pdf", () => ({ generateComprobanteEntregaPDF: vi.fn().mockResolvedValue(Buffer.from("pdf")) }))
vi.mock("@/lib/garantias/config-org", () => ({ leerConfigGarantias: vi.fn().mockResolvedValue({ terminos: "Términos" }) }))

import { generateComprobanteEntregaPDF } from "@/lib/pdf"
import { GET } from "@/app/api/ordenes/[id]/comprobante-entrega/route"

const ESTADOS_GARANTIA = ["ACTIVA", "VENCIDA", "RECLAMADA"]

const orden = {
  id: "o-1",
  organization_id: "org-1",
  sucursal_id: null,
  tecnico_id: null,
  numero_orden: 5,
  codigo_orden: "A-5",
  estado: "ENTREGADO",
  fecha_ingreso: "2026-11-01T15:00:00Z",
  fecha_entrega: "2026-11-05T15:00:00Z",
  firma_cliente_entrega: "data:image/png;base64,AAAA",
  dispositivo: "iPhone 13",
  tipo_dispositivo: "CELULAR",
  clientes: { nombre: "Ana", telefono: "11", email: null },
  users: { nombre: "Beto" },
  tipos_dispositivo: { nombre: "Celular" },
}

function garantias(estado: string) {
  const fila = {
    id: "g-1",
    orden_id: "o-1",
    estado,
    dias_validez: 90,
    fecha_vencimiento: "2027-02-03T12:00:00Z",
    notas: null,
    alcance: "Módulo",
    exclusiones: ["Golpes"],
  }
  const chain = createChainMock(fila)
  chain.neq.mockImplementation((columna: string, valor: string) =>
    columna !== "estado" || ESTADOS_GARANTIA.includes(valor)
      ? chain
      : createChainMock(null, { code: "22P02", message: `invalid input value for enum "EstadoGarantia": "${valor}"` })
  )
  return chain
}

const pedir = () =>
  GET(new Request("http://localhost/api/ordenes/o-1/comprobante-entrega"), { params: Promise.resolve({ id: "o-1" }) })

describe("GET /api/ordenes/[id]/comprobante-entrega — garantía", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it.each(ESTADOS_GARANTIA)("incluye la garantía %s con su vencimiento y cobertura", async (estado) => {
    mockSupabaseFrom({
      ordenes_servicio: createChainMock(orden),
      organizations: createChainMock({ nombre: "Taller", moneda: "ARS", zona_horaria: null }),
      garantias: garantias(estado),
    })

    const res = await pedir()

    expect(res.status).toBe(200)
    expect(vi.mocked(generateComprobanteEntregaPDF).mock.calls[0][0]).toMatchObject({
      garantia: { dias: 90, fechaVencimiento: new Date("2027-02-03T12:00:00Z") },
      cobertura: { alcance: "Módulo", exclusiones: ["Golpes"] },
    })
  })

  it("si no se puede leer la garantía avisa, no entrega un comprobante sin ella", async () => {
    mockSupabaseFrom({
      ordenes_servicio: createChainMock(orden),
      organizations: createChainMock({ nombre: "Taller", moneda: "ARS", zona_horaria: null }),
      garantias: createChainMock(null, { code: "57014", message: "statement timeout" }),
    })

    const res = await pedir()

    expect(res.status).toBe(500)
    expect(generateComprobanteEntregaPDF).not.toHaveBeenCalled()
  })
})

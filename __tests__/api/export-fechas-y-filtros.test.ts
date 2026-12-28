// @vitest-environment node
/** El archivo de órdenes trae lo mismo que la lista filtrada, con los días del taller. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import { mockAuthSuccess } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))

import { GET } from "@/app/api/export/[entity]/route"

const orden = (codigo: string, extra: Record<string, unknown> = {}) => ({
  id: `o-${codigo}`,
  organization_id: "org-1",
  sucursal_id: null,
  codigo_orden: codigo,
  numero_orden: 1,
  estado: "RECIBIDO",
  tecnico_id: "t-1",
  tipo_dispositivo: "CELULAR",
  marca: "Samsung",
  estado_cobro: "PENDIENTE",
  dispositivo: "Equipo",
  fecha_ingreso: "2026-12-10T15:00:00.000Z",
  cliente: { nombre: "Ana", telefono: "11", email: null },
  tecnico: { nombre: "Beto" },
  ...extra,
})

async function exportar(entidad: string, query = "") {
  const res = await GET(new NextRequest(`http://localhost:3000/api/export/${entidad}${query}`), {
    params: Promise.resolve({ entity: entidad }),
  })
  expect(res.status).toBe(200)
  return { texto: await res.text(), archivo: res.headers.get("Content-Disposition") }
}

const montar = (zona: string | null, ordenes: ReturnType<typeof orden>[]) =>
  montarSupabaseEnMemoria({
    organizations: [{ id: "org-1", zona_horaria: zona, vendedores_administran_inventario: false }],
    ordenes_servicio: ordenes,
  })

describe("GET /api/export/ordenes", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    ["tecnicoId=t-1", { tecnico_id: "t-2" }],
    ["tipoDispositivo=CELULAR", { tipo_dispositivo: "TABLET" }],
    ["marca=sams", { marca: "Motorola" }],
    ["estadoCobro=PENDIENTE", { estado_cobro: "PAGADO" }],
  ])("respeta el filtro %s", async (query, otro) => {
    montar(null, [orden("ENTRA"), orden("SOBRA", otro)])

    const { texto } = await exportar("ordenes", `?${query}`)

    expect(texto).toContain("ENTRA")
    expect(texto).not.toContain("SOBRA")
  })

  // Con "Pendientes de cobro" (o cualquier chip, búsqueda o fecha) el archivo traía todo.
  it.each([
    ["cobroPendiente=true", { estado: "ENTREGADO", costo_final: 100 }, { estado: "RECIBIDO", costo_final: null }],
    ["cobroPendiente=true", { estado: "ENTREGADO", costo_final: 100 }, { estado: "ENTREGADO", costo_final: 100, estado_cobro: "COBRADO" }],
    ["activas=true", {}, { estado: "ENTREGADO" }],
    ["sinTecnico=true", { tecnico_id: null }, {}],
    ["conSena=si", { sena: 500 }, { sena: 0 }],
    ["conPresupuesto=no", { presupuesto: null }, { presupuesto: 900 }],
    ["search=moto", { dispositivo: "Moto G9" }, { dispositivo: "Galaxy" }],
    ["search=moto&conSena=no", { dispositivo: "Moto G9", sena: 0 }, { dispositivo: "Moto G8", sena: 500 }],
    ["fechaPrometidaDesde=2026-12-15", { fecha_prometida: "2026-12-16T12:00:00.000Z" }, { fecha_prometida: "2026-12-14T12:00:00.000Z" }],
    ["fechaEntregaHasta=2026-12-15", { fecha_entrega: "2026-12-15T12:00:00.000Z" }, { fecha_entrega: "2026-12-16T12:00:00.000Z" }],
  ])("respeta el filtro de la lista %s", async (query, entra, sobra) => {
    const base = { costo_final: null, sena: 0, presupuesto: null, fecha_prometida: null, fecha_entrega: null, imei: null }
    montar(null, [orden("ENTRA", { ...base, ...entra }), orden("SOBRA", { ...base, ...sobra })])

    const { texto } = await exportar("ordenes", `?${query}`)

    expect(texto).toContain("ENTRA")
    expect(texto).not.toContain("SOBRA")
  })

  it("desde y hasta son días completos del taller", async () => {
    montar(null, [
      orden("NOCHE-9", { fecha_ingreso: "2026-12-10T01:00:00.000Z" }), // 22:00 del 9
      orden("MANIANA-10", { fecha_ingreso: "2026-12-10T12:00:00.000Z" }),
      orden("NOCHE-10", { fecha_ingreso: "2026-12-11T01:00:00.000Z" }), // 22:00 del 10
      orden("DIA-11", { fecha_ingreso: "2026-12-11T12:00:00.000Z" }),
    ])

    const { texto } = await exportar("ordenes", "?desde=2026-12-10&hasta=2026-12-10")

    expect(texto).toContain("MANIANA-10")
    expect(texto).toContain("NOCHE-10")
    expect(texto).not.toContain("NOCHE-9")
    expect(texto).not.toContain("DIA-11")
  })

  it("las fechas del archivo y su nombre usan la zona del taller", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-11T01:30:00.000Z"), toFake: ["Date"] })
    const filas = [orden("X", { fecha_ingreso: "2026-12-11T01:00:00.000Z" })]

    montar(null, filas)
    const argentina = await exportar("ordenes")
    expect(argentina.texto).toContain("2026-12-10")
    expect(argentina.texto).not.toContain("2026-12-11")
    expect(argentina.archivo).toContain("20261210")

    montar("Europe/Madrid", filas)
    const madrid = await exportar("ordenes")
    expect(madrid.texto).toContain("2026-12-11")
    expect(madrid.archivo).toContain("20261211")
  })
})

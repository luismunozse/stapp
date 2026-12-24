/**
 * Revisión 2026-12-23, tanda 2: el seguimiento mostraba en pesos un presupuesto
 * en dólares, la dirección de la organización aunque la orden fuera de otra
 * sucursal, y armaba el WhatsApp sin código de país.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, parseResponse } from "./helpers"

vi.mock("@/lib/public-token", () => ({ getOrderByPublicToken: vi.fn() }))

import { supabaseAdmin } from "@/lib/supabase"
import { getOrderByPublicToken } from "@/lib/public-token"
import { GET } from "@/app/api/public/ordenes/[token]/route"

const orden = {
  id: "o1",
  organization_id: "org-1",
  numero_orden: 7,
  dispositivo: "11 Pro",
  tipo_dispositivo: "CELULAR",
  estado: "PRESUPUESTADO",
  presupuesto: 150,
  notas_credito: [],
  public_token: "tok",
  clientes: { nombre: "Elias" },
  organizations: {
    nombre: "Taller", moneda: "USD", pais: "AR", telefono: "11 4444-1111", direccion: "Casa Central 1",
  },
  sucursales: null as unknown,
}

const cotizacion = {
  id: "c1", numero_cotizacion: "P-1", estado: "ENVIADA", total: 150, created_at: "2026-12-01T12:00:00Z",
  items_cotizacion: [{ id: "i1", descripcion: "Módulo", cantidad: 1, precio_unitario: 150, subtotal: 150, tipo_repuesto: "ALTERNATIVO", costo_unitario: 90 }],
}

async function pedir(cambios: Record<string, unknown> = {}) {
  vi.mocked(getOrderByPublicToken).mockResolvedValue({ orden: { ...orden, ...cambios }, error: null } as any)
  vi.mocked(supabaseAdmin.from).mockImplementation(() => createChainMock([cotizacion]) as any)
  const res = await GET(new Request("http://localhost/api/public/ordenes/tok"), { params: Promise.resolve({ token: "tok" }) })
  return (await parseResponse(res)).body
}

describe("GET /api/public/ordenes/[token]: moneda y contacto", () => {
  beforeEach(() => vi.clearAllMocks())

  it("manda la moneda del taller", async () => {
    expect((await pedir()).moneda).toBe("USD")
  })

  it("manda cuándo se aprobó el presupuesto, para no mostrar un rechazo viejo", async () => {
    const fecha = "2026-12-05T12:00:00Z"
    expect((await pedir({ presupuesto_fecha_aprobacion: fecha })).presupuestoFechaAprobacion).toBe(fecha)
  })

  it("dice si el repuesto es original o alternativo, sin costos", async () => {
    const { cotizaciones } = await pedir()
    expect(cotizaciones[0].items[0].tipoRepuesto).toBe("ALTERNATIVO")
    expect(JSON.stringify(cotizaciones)).not.toContain("90")
  })

  it("sin sucursal usa los datos de la organización y el WhatsApp lleva código de país", async () => {
    const { organizacion } = await pedir()
    expect(organizacion).toMatchObject({ telefono: "11 4444-1111", direccion: "Casa Central 1", whatsapp: "541144441111" })
  })

  it("con sucursal usa la dirección y el teléfono de la sucursal", async () => {
    const { organizacion } = await pedir({
      sucursales: { direccion: "Sucursal Norte 22", telefono: "11 5555-2222", deleted_at: null },
    })
    expect(organizacion).toMatchObject({ telefono: "11 5555-2222", direccion: "Sucursal Norte 22", whatsapp: "541155552222" })
  })

  it("si a la sucursal le falta un dato, o fue eliminada, usa el de la organización", async () => {
    const parcial = await pedir({ sucursales: { direccion: "Sucursal Norte 22", telefono: " ", deleted_at: null } })
    expect(parcial.organizacion).toMatchObject({ telefono: "11 4444-1111", direccion: "Sucursal Norte 22" })
    const eliminada = await pedir({ sucursales: { direccion: "Vieja 1", telefono: "11 9999-9999", deleted_at: "2026-01-01" } })
    expect(eliminada.organizacion).toMatchObject({ telefono: "11 4444-1111", direccion: "Casa Central 1" })
  })

  it("un teléfono al que no se le puede escribir no arma WhatsApp", async () => {
    const { organizacion } = await pedir({ organizations: { ...orden.organizations, telefono: "4444-1111" } })
    expect(organizacion.telefono).toBe("4444-1111")
    expect(organizacion.whatsapp).toBeNull()
  })
})

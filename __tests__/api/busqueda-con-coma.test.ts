// @vitest-environment node
/**
 * Buscar "Pérez, Juan" o "Módulo (original)" rompía el filtro .or() de PostgREST: la lista daba
 * error. La base en memoria lo analiza con las reglas reales, así que una coma suelta también
 * falla acá.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"

vi.mock("@/lib/subscriptions", () => ({ hasPlanFeature: vi.fn().mockResolvedValue(true) }))

import { GET as clientesGet } from "@/app/api/clientes/route"
import { GET as catalogoGet } from "@/app/api/proveedores/[id]/catalogo/route"
import { GET as kitsGet } from "@/app/api/inventario/kits/route"
import { GET as ordenesTecnicoGet } from "@/app/api/tecnicos/[id]/ordenes/route"
import { GET as exportGet } from "@/app/api/export/[entity]/route"

const ORG = { id: "org-1", zona_horaria: null, vendedores_administran_inventario: false }
const cliente = (id: string, nombre: string) => ({
  id,
  organization_id: "org-1",
  nombre,
  telefono: "11",
  dni: null,
  email: null,
  sectores_texto: null,
  created_at: "2026-12-01T12:00:00Z",
  deuda_pendiente: "0",
  ordenes_count: 0,
  ultima_visita: null,
})
const url = (ruta: string, clave: string, valor: string) => `http://localhost:3000${ruta}?${clave}=${encodeURIComponent(valor)}`

describe("búsquedas con coma o paréntesis", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })

  it("clientes", async () => {
    montarSupabaseEnMemoria({ organizations: [ORG], v_clientes_resumen: [cliente("c1", "Pérez Juan"), cliente("c2", "Gómez")] })

    const { status, body } = await parseResponse(await clientesGet(new Request(url("/api/clientes", "search", "Pérez, Juan"))))

    expect(status).toBe(200)
    expect(body.data.map((c: { id: string }) => c.id)).toEqual(["c1"])
  })

  it("exportación de clientes", async () => {
    montarSupabaseEnMemoria({ organizations: [ORG], clientes: [cliente("c1", "Pérez Juan"), cliente("c2", "Gómez")] })

    const res = await exportGet(new NextRequest(url("/api/export/clientes", "search", "Pérez, Juan")), {
      params: Promise.resolve({ entity: "clientes" }),
    })

    expect(res.status).toBe(200)
    const texto = await res.text()
    expect(texto).toContain("Pérez Juan")
    expect(texto).not.toContain("Gómez")
  })

  it("catálogo del proveedor", async () => {
    const item = (id: string, nombre: string) => ({
      id, organization_id: "org-1", proveedor_id: "p1", nombre, codigo_proveedor: null, descripcion: null, precio_referencia: 1, inventario: null,
    })
    montarSupabaseEnMemoria({
      organizations: [ORG],
      proveedores: [{ id: "p1", organization_id: "org-1" }],
      proveedor_catalogo_items: [item("i1", "Módulo original"), item("i2", "Batería")],
    })

    const res = await catalogoGet(new Request(url("/api/proveedores/p1/catalogo", "q", "Módulo (original)")), {
      params: Promise.resolve({ id: "p1" }),
    })

    expect(res.status).toBe(200)
    const texto = await res.text()
    expect(texto).toContain("Módulo original")
    expect(texto).not.toContain("Batería")
  })

  it("kits de inventario", async () => {
    const kit = (id: string, nombre: string) => ({
      id, organization_id: "org-1", codigo: null, nombre, es_kit: true, deleted_at: null, stock: 1, stock_reservado: 0,
      precio_compra: 1, precio_venta: 2, tipo_kit: "ENSAMBLADO", imagen_url: null, categoria: null, tipo_dispositivo: null,
    })
    montarSupabaseEnMemoria({ organizations: [ORG], inventario: [kit("k1", "Kit cámara trasera"), kit("k2", "Kit PC")] })

    const res = await kitsGet(new Request(url("/api/inventario/kits", "search", "cámara, trasera)")))

    expect(res.status).toBe(200)
    const texto = await res.text()
    expect(texto).toContain("k1")
    expect(texto).not.toContain("k2")
  })

  it("órdenes de un técnico", async () => {
    const orden = (id: string, dispositivo: string) => ({
      id, organization_id: "org-1", tecnico_id: "t1", numero_orden: 1, codigo_orden: "A", dispositivo, estado: "RECIBIDO",
      fecha_ingreso: "2026-12-01T12:00:00Z", fecha_completado: null, fecha_prometida: null, costo_final: 0, clientes: { nombre: "Ana" },
    })
    montarSupabaseEnMemoria({
      organizations: [ORG],
      users: [{ id: "t1", organization_id: "org-1", rol: "TECNICO" }],
      ordenes_servicio: [orden("o1", "Moto G8 plus"), orden("o2", "iPhone")],
    })

    const res = await ordenesTecnicoGet(new Request(url("/api/tecnicos/t1/ordenes", "q", "G8 (plus)")), {
      params: Promise.resolve({ id: "t1" }),
    })

    expect(res.status).toBe(200)
    const texto = await res.text()
    expect(texto).toContain("Moto G8 plus")
    expect(texto).not.toContain("iPhone")
  })
})

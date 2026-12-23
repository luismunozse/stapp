// @vitest-environment node
/**
 * Qué preguntas llegan como obligatorias según el tipo que se recibe: al crear la
 * orden (by-device-type) y al cargar el checklist desde la ficha (ordenes/[id]/checklist).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, mockSupabaseFrom, createChainMock, createGetRequest, parseResponse } from "./helpers"
import { GET as porTipo } from "@/app/api/checklist-templates/by-device-type/route"
import { GET as deOrden } from "@/app/api/ordenes/[id]/checklist/route"

const cargarOrden = vi.hoisted(() => vi.fn())
vi.mock("@/lib/ordenes/alcance", () => ({
  actorDeSesion: () => ({}),
  cargarOrdenEnAlcance: cargarOrden,
}))

const item = (id: string, label: string, requerido = true) => ({
  id, label, tipo: "BOOLEAN", categoria: "OTRO", opciones: null, orden: 0, requerido,
})

const general = {
  id: "tpl-general",
  nombre: "Checklist de Recepción",
  tipo_dispositivo_id: null,
  checklist_template_items: [item("a", "Pantalla en buen estado"), item("b", "Cable power"), item("c", "Cargador incluido", false)],
}
const deCelular = {
  id: "tpl-celular",
  nombre: "Recepción Celular",
  tipo_dispositivo_id: "tipo-celular",
  checklist_template_items: [item("d", "Estado de pantalla")],
}

const TIPOS: Record<string, { codigo: string; nombre: string }> = {
  "tipo-celular": { codigo: "CELULAR", nombre: "Celular" },
  "tipo-tv": { codigo: "TV", nombre: "Televisor" },
}

/** checklist_templates que responde según los filtros, como la base. */
function plantillas(filas: Array<typeof general | typeof deCelular>) {
  return () => {
    const filtros: Array<(f: any) => boolean> = []
    const chain: any = createChainMock()
    chain.eq = vi.fn((col: string, val: unknown) => {
      if (col === "tipo_dispositivo_id") filtros.push((f) => f[col] === val)
      return chain
    })
    chain.is = vi.fn((col: string, val: unknown) => {
      filtros.push((f) => f[col] === val)
      return chain
    })
    const resolver = async () => ({ data: filas.find((f) => filtros.every((x) => x(f))) ?? null, error: null })
    chain.single = vi.fn(resolver)
    chain.maybeSingle = vi.fn(resolver)
    return chain
  }
}

async function preparar(filas: Array<typeof general | typeof deCelular>, tipoId: string, rubro = "electronica") {
  const { supabaseAdmin } = await import("@/lib/supabase")
  const nuevaPlantilla = plantillas(filas)
  const fila = (data: unknown) => {
    const chain: any = createChainMock(data)
    chain.maybeSingle = vi.fn().mockResolvedValue({ data, error: null })
    return chain
  }
  mockSupabaseFrom({})
  vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
    if (tabla === "checklist_templates") return nuevaPlantilla()
    if (tabla === "organizations") return fila({ rubro })
    if (tabla === "tipos_dispositivo") return fila(TIPOS[tipoId])
    return fila(null)
  }) as any)
  cargarOrden.mockResolvedValue({ orden: { id: "o-1", tipo_dispositivo_id: tipoId } })
  mockAuthSuccess()
}

const obligatorias = (template: any) => template.items.filter((i: any) => i.requerido).map((i: any) => i.label)

async function pedir(ruta: "por tipo" | "de la orden", tipoId: string) {
  const res =
    ruta === "por tipo"
      ? await porTipo(createGetRequest(`http://localhost:3000/api/checklist-templates/by-device-type?tipoDispositivoId=${tipoId}`))
      : await deOrden(createGetRequest(), { params: Promise.resolve({ id: "o-1" }) })
  const { status, body } = await parseResponse(res)
  expect(status).toBe(200)
  return body.template
}

beforeEach(() => vi.clearAllMocks())

describe.each(["por tipo", "de la orden"] as const)("obligatorias del checklist — %s", (ruta) => {
  it("televisor con la plantilla general: solo frena lo que agregó el taller", async () => {
    await preparar([general], "tipo-tv")
    const template = await pedir(ruta, "tipo-tv")
    expect(template.items).toHaveLength(3)
    expect(obligatorias(template)).toEqual(["Cable power"])
  })

  it("celular con la plantilla general: igual que antes", async () => {
    await preparar([general], "tipo-celular")
    expect(obligatorias(await pedir(ruta, "tipo-celular"))).toEqual(["Pantalla en buen estado", "Cable power"])
  })

  it("televisor que toma prestada la plantilla de celular: nada frena", async () => {
    await preparar([deCelular], "tipo-tv")
    const template = await pedir(ruta, "tipo-tv")
    expect(template.id).toBe("tpl-celular")
    expect(obligatorias(template)).toEqual([])
  })

  it("celular con su propia plantilla: igual que antes", async () => {
    await preparar([general, deCelular], "tipo-celular")
    const template = await pedir(ruta, "tipo-celular")
    expect(template.id).toBe("tpl-celular")
    expect(obligatorias(template)).toEqual(["Estado de pantalla"])
  })

  it("otro rubro: igual que antes", async () => {
    await preparar([general], "tipo-tv", "electrodomesticos")
    expect(obligatorias(await pedir(ruta, "tipo-tv"))).toEqual(["Pantalla en buen estado", "Cable power"])
  })
})

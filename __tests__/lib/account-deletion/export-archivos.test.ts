// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from "vitest"
import { unzipSync, strFromU8 } from "fflate"
import {
  MAX_PARTE_BYTES, buildArchivosStream, listarArchivos, partirEnPartes, type ArchivoTaller,
} from "@/lib/account-deletion/export-archivos"
import { supabaseAdmin } from "@/lib/supabase"
import { baseSimulada } from "./base-simulada"

const ORG = "o1"
const MB = 1024 * 1024

const archivo = (n: number, bytes: number): ArchivoTaller => ({
  clave: `f${n}`,
  nombre: `ordenes/0000${n}/foto-${n}.jpg`,
  bytes,
  creado: `2026-01-0${n}T00:00:00Z`,
  fuente: { bucket: "fotos-ordenes", path: `${ORG}/ord/${n}.jpg` },
})

describe("partirEnPartes", () => {
  it("el tope es de 100 MB", () => expect(MAX_PARTE_BYTES).toBe(100 * MB))
  it("sin archivos no hay partes", () => expect(partirEnPartes([])).toEqual([]))

  it("ninguna parte pasa el tope y no se pierde ningún archivo", () => {
    const todos = [1, 2, 3, 4, 5].map((n) => archivo(n, 40 * MB))
    const partes = partirEnPartes(todos)
    expect(partes.map((p) => p.length)).toEqual([2, 2, 1])
    expect(partes.flat()).toEqual(todos)
  })

  it("un archivo más grande que el tope va solo", () => {
    const partes = partirEnPartes([archivo(1, 10), archivo(2, 500), archivo(3, 10)], 100)
    expect(partes.map((p) => p.map((a) => a.clave))).toEqual([["f1"], ["f2"], ["f3"]])
  })

  it("subir una foto nueva no cambia las partes ya descargadas", () => {
    const todos = [1, 2, 3].map((n) => archivo(n, 60))
    const antes = partirEnPartes(todos, 100)
    const despues = partirEnPartes([...todos, archivo(4, 60)], 100)
    expect(despues.slice(0, antes.length)).toEqual(antes)
  })
})

const foto = (id: string, orden: string, extra: Record<string, unknown> = {}) => ({
  id, orden_id: orden, tipo: "INGRESO", size: 1000, mime: "image/jpeg",
  storage_path: `${ORG}/${orden}/${id}.jpg`, url: null, created_at: "2026-02-01T10:00:00Z", ...extra,
})
const orden = (id: string, codigo: string | null, extra: Record<string, unknown> = {}) => ({
  id, organization_id: ORG, codigo_orden: codigo, numero_orden: null, fecha_ingreso: "2026-01-01T00:00:00Z", ...extra,
})

describe("listarArchivos", () => {
  beforeEach(() => vi.clearAllMocks())

  it("pone fotos y firmas en la carpeta de su orden", async () => {
    baseSimulada({
      ordenes_servicio: [
        orden("a", "00012", { firma_cliente_entrega: "iVBOR", fecha_entrega: "2026-03-01T00:00:00Z", presupuesto_firma_path: `${ORG}/presupuesto/a/x.png` }),
      ],
      fotos_orden: [foto("foto000001", "a"), foto("foto000002", "a", { tipo: "ENTREGA", storage_path: `${ORG}/a/z.webp` })],
    })
    const lista = await listarArchivos(ORG)
    expect(lista.map((a) => a.nombre).sort()).toEqual([
      "ordenes/00012/entrega-000002.webp",
      "ordenes/00012/firma-entrega.png",
      "ordenes/00012/firma-presupuesto.png",
      "ordenes/00012/ingreso-000001.jpg",
    ])
    expect(lista.find((a) => a.nombre.endsWith("firma-entrega.png"))!.fuente).toEqual({
      tabla: "ordenes_servicio", columna: "firma_cliente_entrega", id: "a",
    })
  })

  it("suma inventario, comprobantes de gastos, proveedores y reclamos de garantía", async () => {
    baseSimulada({
      inventario: [{ id: "i1", organization_id: ORG, codigo: "PAN/01", nombre: "Pantalla", imagen_path: `${ORG}/i1/suelta.jpg` }],
      inventario_imagenes: [{ id: "img000001", organization_id: ORG, inventario_id: "i1", path: `${ORG}/i1/1.jpg`, created_at: "2026-01-02T00:00:00Z" }],
      movimientos_caja: [{ id: "mov000001", organization_id: ORG, comprobante_url: `${ORG}/1-a.pdf`, created_at: "2026-01-03T00:00:00Z" }],
      proveedor_adjuntos: [{ id: "adj000001", organization_id: ORG, nombre: "Lista de precios.pdf", file_path: `${ORG}/p1/x.pdf`, size_bytes: 55, created_at: "2026-01-04T00:00:00Z" }],
      reclamos_garantia_fotos: [{ id: "rec000001", organization_id: ORG, reclamo_id: "reclamo000009", storage_path: `${ORG}/reclamos/r/1.jpg`, size: 44, created_at: "2026-01-05T00:00:00Z" }],
    })
    const nombres = (await listarArchivos(ORG)).map((a) => a.nombre).sort()
    expect(nombres).toEqual([
      "comprobantes_gastos/2026-01-03-000001.pdf",
      "garantias/reclamo-000009/foto-000001.jpg",
      "inventario/PAN_01-000001.jpg",
      "inventario/PAN_01-i1.jpg",
      "proveedores/Lista_de_precios-000001.pdf",
    ])
  })

  it("dos órdenes con el mismo código, o sin código, no se pisan", async () => {
    baseSimulada({
      ordenes_servicio: [
        orden("a", "00001", { firma_cliente_entrega: "x" }),
        orden("b", "00001", { firma_cliente_entrega: "x" }),
        orden("c", null, { firma_cliente_entrega: "x" }),
      ],
    })
    const nombres = (await listarArchivos(ORG)).map((a) => a.nombre)
    expect(new Set(nombres).size).toBe(3)
    expect(nombres).toContain("ordenes/c/firma-entrega.png")
  })

  it("descarta un archivo que está en la carpeta de otro taller", async () => {
    baseSimulada({
      ordenes_servicio: [orden("a", "00001")],
      fotos_orden: [foto("foto000001", "a", { storage_path: "otro/a/1.jpg" }), foto("foto000002", "a", { storage_path: `${ORG}/../otro/1.jpg` })],
    })
    expect(await listarArchivos(ORG)).toEqual([])
  })

  it("ordena por fecha de carga", async () => {
    baseSimulada({
      ordenes_servicio: [orden("a", "00001")],
      fotos_orden: [foto("foto000001", "a", { created_at: "2026-05-01T00:00:00Z" }), foto("foto000002", "a", { created_at: "2026-02-01T00:00:00Z" })],
    })
    expect((await listarArchivos(ORG)).map((a) => a.clave)).toEqual(["fotos_orden:foto000002", "fotos_orden:foto000001"])
  })

  it("un error de lectura no devuelve una lista incompleta", async () => {
    baseSimulada({}, { inventario_imagenes: "caída" })
    await expect(listarArchivos(ORG)).rejects.toThrow("inventario_imagenes: caída")
  })
})

describe("buildArchivosStream", () => {
  beforeEach(() => vi.clearAllMocks())

  const storage = (contenido: Record<string, string>) => {
    const download = vi.fn(async (path: string) =>
      path in contenido ? { data: new Blob([contenido[path]]), error: null } : { data: null, error: { message: "Object not found" } }
    )
    ;(supabaseAdmin as any).storage = { from: vi.fn(() => ({ download })) }
    return download
  }
  const abrir = async (archivos: ArchivoTaller[]) =>
    unzipSync(new Uint8Array(await new Response(buildArchivosStream(archivos)).arrayBuffer()))

  it("trae las fotos y decodifica las firmas guardadas en la base", async () => {
    storage({ [`${ORG}/ord/1.jpg`]: "FOTO" })
    baseSimulada({ ordenes_servicio: [{ id: "a", firma_cliente_entrega: `data:image/png;base64,${Buffer.from("FIRMA").toString("base64")}` }] })
    const zip = await abrir([
      archivo(1, 4),
      { clave: "x", nombre: "ordenes/1/firma-entrega.png", bytes: 5, creado: "2026-01-01", fuente: { tabla: "ordenes_servicio", columna: "firma_cliente_entrega", id: "a" } },
    ])
    expect(strFromU8(zip["ordenes/00001/foto-1.jpg"])).toBe("FOTO")
    expect(strFromU8(zip["ordenes/1/firma-entrega.png"])).toBe("FIRMA")
    expect(zip["no-incluidos.csv"]).toBeUndefined()
  })

  it("una foto que ya no está se lista y el resto baja igual", async () => {
    storage({ [`${ORG}/ord/2.jpg`]: "DOS" })
    const zip = await abrir([archivo(1, 4), archivo(2, 4)])
    expect(strFromU8(zip["ordenes/00002/foto-2.jpg"])).toBe("DOS")
    expect(strFromU8(zip["no-incluidos.csv"])).toContain("ordenes/00001/foto-1.jpg")
    expect(strFromU8(zip["no-incluidos.csv"])).not.toContain("foto-2")
  })

  it("no baja más de 8 archivos a la vez", async () => {
    let enVuelo = 0
    let maximo = 0
    ;(supabaseAdmin as any).storage = {
      from: () => ({
        download: async () => {
          maximo = Math.max(maximo, ++enVuelo)
          await new Promise((r) => setTimeout(r, 2))
          enVuelo--
          return { data: new Blob(["x"]), error: null }
        },
      }),
    }
    const muchos = Array.from({ length: 40 }, (_, i) => ({ ...archivo(1, 1), clave: `f${i}`, nombre: `f${i}.jpg` }))
    expect(Object.keys(await abrir(muchos))).toHaveLength(40)
    expect(maximo).toBeLessThanOrEqual(8)
    expect(maximo).toBeGreaterThan(1)
  })
})

import { supabaseAdmin, STORAGE_BUCKETS } from "@/lib/supabase"
import { pathDesdeReferencia } from "@/lib/storage-privado"
import { rowsToCsv } from "./export-csv"
import { codigoDeOrden } from "./export-datos"
import { fetchAllRows, fetchByIds, type Row } from "./leer-filas"
import { PROVEEDOR_ADJUNTOS_BUCKET } from "./storage"
import { buildZipStream } from "./zip"

/** Peso máximo de cada ZIP de fotos. El ZIP se arma en memoria (ver zip.ts). */
export const MAX_PARTE_BYTES = 100 * 1024 * 1024
/** Tiempo para juntar los archivos; el resto de los 240 s de la ruta es para que terminen de bajar. */
const PRESUPUESTO_MS = 150_000
const EN_PARALELO = 8
const FIRMAS_POR_PEDIDO = 50

// Peso estimado de lo que no lo tiene guardado: solo sirve para repartir en partes.
const BYTES_FIRMA = 20 * 1024
const BYTES_FOTO_INVENTARIO = 150 * 1024
const BYTES_COMPROBANTE = 500 * 1024

type FuenteStorage = { bucket: string; path: string }
/** Firma guardada en una columna, como PNG en base64. */
type FuenteBase = { tabla: string; columna: string; id: string }

export interface ArchivoTaller {
  clave: string
  /** Ruta dentro del ZIP. */
  nombre: string
  bytes: number
  /** Fecha de carga (ISO): define el orden y, con él, en qué parte cae. */
  creado: string
  fuente: FuenteStorage | FuenteBase
}

const corto = (id: unknown) => String(id).slice(-6)

function seguro(texto: unknown, siVacio: unknown): string {
  const limpio = String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .slice(0, 60)
  return /[A-Za-z0-9]/.test(limpio) ? limpio : String(siVacio)
}

const extension = (path: string) => path.match(/\.([A-Za-z0-9]{1,5})$/)?.[1].toLowerCase() ?? "bin"

function fecha(...valores: unknown[]): string {
  for (const v of valores) {
    if (!v) continue
    const d = new Date(String(v))
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  return new Date(0).toISOString()
}

/** Todos los archivos del taller, del más viejo al más nuevo. */
export async function listarArchivos(orgId: string): Promise<ArchivoTaller[]> {
  const delTaller = (q: any) => q.eq("organization_id", orgId)
  const lista: ArchivoTaller[] = []

  const deStorage = (p: { clave: string; nombre: (ext: string) => string; bytes: unknown; estimado?: number; creado: string; bucket: string; path: string | null }) => {
    // El path sale de la base: nunca se baja algo que no esté en la carpeta de este taller.
    if (!p.path || !p.path.startsWith(`${orgId}/`) || p.path.split("/").includes("..")) return
    lista.push({
      clave: p.clave,
      nombre: p.nombre(extension(p.path)),
      bytes: Number(p.bytes) || p.estimado || BYTES_COMPROBANTE,
      creado: p.creado,
      fuente: { bucket: p.bucket, path: p.path },
    })
  }

  /** Filas con esa firma cargada. Pide solo el id: la firma se lee recién al armar el ZIP. */
  const deBase = (tabla: string, columna: string, filas: Row[], nombre: (f: Row) => string, creado: (f: Row) => string) => {
    for (const f of filas) {
      lista.push({
        clave: `${tabla}.${columna}:${f.id}`,
        nombre: nombre(f),
        bytes: BYTES_FIRMA,
        creado: creado(f),
        fuente: { tabla, columna, id: String(f.id) },
      })
    }
  }
  const conValor = (columna: string) => (q: any) => delTaller(q).not(columna, "is", null)

  // ── Órdenes ──
  const COLUMNAS_ORDEN = "id, codigo_orden, numero_orden, presupuesto_firma_path, fecha_ingreso, fecha_entrega, presupuesto_fecha_aprobacion"
  const ordenes = await fetchAllRows("ordenes_servicio", COLUMNAS_ORDEN, delTaller)
  const ordenIds = ordenes.map((o) => String(o.id))
  const carpetas = new Map(ordenes.map((o) => [String(o.id), `ordenes/${seguro(codigoDeOrden(o), o.id)}`]))
  const carpeta = (ordenId: unknown) => carpetas.get(String(ordenId)) ?? `ordenes/${seguro(ordenId, "sin-orden")}`

  for (const f of await fetchByIds("fotos_orden", "orden_id", ordenIds)) {
    deStorage({
      clave: `fotos_orden:${f.id}`,
      nombre: (ext) => `${carpeta(f.orden_id)}/${seguro(f.tipo, "foto").toLowerCase()}-${corto(f.id)}.${ext}`,
      bytes: f.size,
      creado: fecha(f.created_at),
      bucket: STORAGE_BUCKETS.FOTOS_ORDENES,
      path: pathDesdeReferencia("FOTOS_ORDENES", f.storage_path as string | null) ?? pathDesdeReferencia("FOTOS_ORDENES", f.url as string | null),
    })
  }
  for (const [columna, nombre] of [
    ["firma_cliente_recepcion", "firma-recepcion"],
    ["firma_cliente_entrega", "firma-entrega"],
    ["firma_encargado_entrega", "firma-encargado"],
  ] as const) {
    deBase(
      "ordenes_servicio",
      columna,
      await fetchAllRows("ordenes_servicio", COLUMNAS_ORDEN, conValor(columna)),
      (o) => `${carpeta(o.id)}/${nombre}.png`,
      (o) => (columna === "firma_cliente_recepcion" ? fecha(o.fecha_ingreso) : fecha(o.fecha_entrega, o.fecha_ingreso))
    )
  }
  for (const o of ordenes) {
    deStorage({
      clave: `presupuesto_firma:${o.id}`,
      nombre: (ext) => `${carpeta(o.id)}/firma-presupuesto.${ext}`,
      bytes: BYTES_FIRMA,
      creado: fecha(o.presupuesto_fecha_aprobacion, o.fecha_ingreso),
      bucket: STORAGE_BUCKETS.FIRMAS,
      path: pathDesdeReferencia("FIRMAS", o.presupuesto_firma_path as string | null),
    })
  }
  deBase(
    "checklist_recepcion",
    "firma_cliente",
    await fetchByIds("checklist_recepcion", "orden_id", ordenIds, "id, orden_id, created_at", (q) => q.not("firma_cliente", "is", null)),
    (c) => `${carpeta(c.orden_id)}/firma-checklist.png`,
    (c) => fecha(c.created_at)
  )
  for (const p of await fetchAllRows("pagos_informados", "id, orden_id, comprobante_path, created_at", delTaller)) {
    deStorage({
      clave: `pagos_informados:${p.id}`,
      nombre: (ext) => `${carpeta(p.orden_id)}/comprobante-pago-${corto(p.id)}.${ext}`,
      bytes: BYTES_COMPROBANTE,
      creado: fecha(p.created_at),
      bucket: STORAGE_BUCKETS.COMPROBANTES_GASTOS,
      path: pathDesdeReferencia("COMPROBANTES_GASTOS", p.comprobante_path as string | null),
    })
  }

  // ── Presupuestos, recepciones y garantías ──
  deBase(
    "cotizaciones",
    "firma_aprobacion",
    await fetchAllRows("cotizaciones", "id, numero_cotizacion, fecha_aprobacion, created_at", conValor("firma_aprobacion")),
    (c) => `presupuestos/${seguro(c.numero_cotizacion, c.id)}-firma.png`,
    (c) => fecha(c.fecha_aprobacion, c.created_at)
  )
  deBase(
    "recepciones",
    "firma_cliente",
    await fetchAllRows("recepciones", "id, codigo, created_at", conValor("firma_cliente")),
    (r) => `recepciones/${seguro(r.codigo, r.id)}-firma.png`,
    (r) => fecha(r.created_at)
  )
  for (const f of await fetchAllRows("reclamos_garantia_fotos", "id, reclamo_id, storage_path, size, created_at", delTaller)) {
    deStorage({
      clave: `reclamos_garantia_fotos:${f.id}`,
      nombre: (ext) => `garantias/reclamo-${corto(f.reclamo_id)}/foto-${corto(f.id)}.${ext}`,
      bytes: f.size,
      creado: fecha(f.created_at),
      bucket: STORAGE_BUCKETS.FOTOS_ORDENES,
      path: pathDesdeReferencia("FOTOS_ORDENES", f.storage_path as string | null),
    })
  }

  // ── Inventario, gastos y proveedores ──
  const inventario = await fetchAllRows("inventario", "id, codigo, nombre, imagen_path, created_at, updated_at", delTaller)
  const producto = new Map(inventario.map((i) => [String(i.id), seguro(i.codigo || i.nombre, i.id)]))
  const imagenes = await fetchAllRows("inventario_imagenes", "id, inventario_id, path, created_at", delTaller)
  const deInventario = (clave: string, id: unknown, inventarioId: unknown, path: unknown, creado: string) =>
    deStorage({
      clave,
      nombre: (ext) => `inventario/${producto.get(String(inventarioId)) ?? "producto"}-${corto(id)}.${ext}`,
      bytes: BYTES_FOTO_INVENTARIO,
      creado,
      bucket: STORAGE_BUCKETS.FOTOS_INVENTARIO,
      path: path as string | null,
    })
  for (const f of imagenes) deInventario(`inventario_imagenes:${f.id}`, f.id, f.inventario_id, f.path, fecha(f.created_at))
  const yaListadas = new Set(imagenes.map((f) => f.path))
  for (const i of inventario) {
    if (!yaListadas.has(i.imagen_path)) deInventario(`inventario:${i.id}`, i.id, i.id, i.imagen_path, fecha(i.updated_at, i.created_at))
  }

  for (const m of await fetchAllRows("movimientos_caja", "id, comprobante_url, fecha, created_at", conValor("comprobante_url"))) {
    deStorage({
      clave: `movimientos_caja:${m.id}`,
      nombre: (ext) => `comprobantes_gastos/${fecha(m.fecha, m.created_at).slice(0, 10)}-${corto(m.id)}.${ext}`,
      bytes: BYTES_COMPROBANTE,
      creado: fecha(m.created_at),
      bucket: STORAGE_BUCKETS.COMPROBANTES_GASTOS,
      path: pathDesdeReferencia("COMPROBANTES_GASTOS", m.comprobante_url as string | null),
    })
  }
  for (const a of await fetchAllRows("proveedor_adjuntos", "id, nombre, file_path, size_bytes, created_at", delTaller)) {
    deStorage({
      clave: `proveedor_adjuntos:${a.id}`,
      nombre: (ext) => `proveedores/${seguro(String(a.nombre ?? "").replace(/\.[A-Za-z0-9]{1,5}$/, ""), "adjunto")}-${corto(a.id)}.${ext}`,
      bytes: a.size_bytes,
      creado: fecha(a.created_at),
      bucket: PROVEEDOR_ADJUNTOS_BUCKET,
      path: a.file_path as string | null,
    })
  }

  lista.sort((a, b) => (a.creado === b.creado ? (a.clave < b.clave ? -1 : 1) : a.creado < b.creado ? -1 : 1))

  // Códigos de orden repetidos: el segundo archivo con el mismo nombre lleva -2.
  const usados = new Set<string>()
  for (const a of lista) {
    const base = a.nombre
    for (let n = 2; usados.has(a.nombre); n++) a.nombre = base.replace(/(\.[A-Za-z0-9]+)$/, `-${n}$1`)
    usados.add(a.nombre)
  }
  return lista
}

/**
 * Reparte en orden, sin reacomodar: así un archivo nuevo (que va al final)
 * no cambia las partes que ya se descargaron.
 */
export function partirEnPartes(archivos: ArchivoTaller[], maxBytes = MAX_PARTE_BYTES): ArchivoTaller[][] {
  const partes: ArchivoTaller[][] = []
  let peso = 0
  for (const a of archivos) {
    if (partes.length === 0 || peso + a.bytes > maxBytes) {
      partes.push([])
      peso = 0
    }
    partes[partes.length - 1].push(a)
    peso += a.bytes
  }
  return partes
}

async function leerFirmas(archivos: ArchivoTaller[]): Promise<Map<string, string>> {
  const grupos = new Map<string, FuenteBase[]>()
  for (const { fuente } of archivos) {
    if (!("tabla" in fuente)) continue
    const clave = `${fuente.tabla}.${fuente.columna}`
    grupos.set(clave, [...(grupos.get(clave) ?? []), fuente])
  }
  const firmas = new Map<string, string>()
  for (const [clave, fuentes] of grupos) {
    const { tabla, columna } = fuentes[0]
    for (let i = 0; i < fuentes.length; i += FIRMAS_POR_PEDIDO) {
      const ids = fuentes.slice(i, i + FIRMAS_POR_PEDIDO).map((f) => f.id)
      for (const fila of await fetchByIds(tabla, "id", ids, `id, ${columna}`)) {
        if (fila[columna]) firmas.set(`${clave}:${fila.id}`, String(fila[columna]))
      }
    }
  }
  return firmas
}

/** ZIP de una parte. Lo que no se pudo leer queda anotado en no-incluidos.csv. */
export function buildArchivosStream(archivos: ArchivoTaller[]): ReadableStream<Uint8Array> {
  return buildZipStream(async (zip) => {
    const limite = Date.now() + PRESUPUESTO_MS
    const faltantes: Array<{ archivo: string; motivo: string }> = []
    const firmas = await leerFirmas(archivos)

    const leer = async ({ fuente }: ArchivoTaller): Promise<Uint8Array | string> => {
      if (Date.now() > limite) return "se acabó el tiempo: volvé a descargar esta parte"
      if ("tabla" in fuente) {
        const base64 = firmas.get(`${fuente.tabla}.${fuente.columna}:${fuente.id}`)
        return base64 ? new Uint8Array(Buffer.from(base64.replace(/^data:[^,]*,/, ""), "base64")) : "la firma ya no está"
      }
      try {
        const { data, error } = await supabaseAdmin.storage.from(fuente.bucket).download(fuente.path)
        if (error || !data) return "no se pudo leer el archivo"
        return new Uint8Array(await data.arrayBuffer())
      } catch {
        return "no se pudo leer el archivo"
      }
    }

    let siguiente = 0
    const trabajar = async () => {
      while (siguiente < archivos.length) {
        const archivo = archivos[siguiente++]
        const contenido = await leer(archivo)
        if (typeof contenido === "string") faltantes.push({ archivo: archivo.nombre, motivo: contenido })
        else zip.addBytes(archivo.nombre, contenido, { store: true })
      }
    }
    await Promise.all(Array.from({ length: Math.min(EN_PARALELO, archivos.length) }, trabajar))

    if (faltantes.length > 0) zip.addText("no-incluidos.csv", rowsToCsv(faltantes))
  })
}

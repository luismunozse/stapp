import { z } from "zod"
import { hasInventarioAccess, resolveVendedoresHabilitados } from "@/lib/auth-utils"
import { montoLocal, resolverContextoValuacion } from "@/lib/currency/valuacion.server"
import { fetchAllRows, fetchAllRowsIn } from "@/lib/fetch-all-rows"
import { supabaseAdmin } from "@/lib/supabase"
import { etiquetaVariante } from "@/lib/variantes"
import { sucursalDeLectura } from "./alcance-lista"
import { MAX_FILAS, unoDe } from "./comun"
import type { ContextoHerramienta, Herramienta } from "./tipos"

const ESTADOS = ["stock_bajo", "sin_stock"] as const
type EstadoStock = (typeof ESTADOS)[number]

const inputSchema = z.object({
  texto: z.string().trim().min(1).max(80).optional(),
  estado: z.enum(ESTADOS).optional(),
  limite: z.number().int().min(1).max(MAX_FILAS).optional(),
})

const MAX_PALABRAS = 6
const MAX_DEPOSITOS_POR_PRODUCTO = 10
/** El mismo default que la pantalla cuando la organización no fijó su umbral. */
const UMBRAL_DEFAULT = 5

const COLUMNAS = "id, codigo, nombre, categoria, stock, stock_reservado, precio_venta, moneda, stock_minimo, es_kit, tipo_kit, atributos, deleted_at"

const PALABRAS_VACIAS = new Set(["de", "del", "la", "las", "el", "los", "para", "con", "un", "una", "y", "en"])

/**
 * Las palabras a buscar, sin nada que PostgREST pueda leer como parte del filtro. Una vocal
 * acentuada vale por cualquier letra y se ignora el plural: "módulos" encuentra "Modulo".
 */
function palabrasDe(texto: string): string[] {
  const todas = texto
    .toLowerCase()
    .split(/\s+/)
    .map((p) => p.replace(/[%_,()*\\"]/g, ""))
    .filter(Boolean)
  const utiles = todas.filter((p) => !PALABRAS_VACIAS.has(p))
  return (utiles.length > 0 ? utiles : todas)
    .map((p) => (p.length > 4 && p.endsWith("s") ? p.slice(0, -1) : p))
    .map((p) => p.replace(/[áéíóúüñ]/g, "_"))
    .slice(0, MAX_PALABRAS)
}

/** Para reintentar cuando no hubo resultados: "modulo" también encuentra "Módulo". */
const sinVocales = (palabras: string[]) => palabras.map((p) => p.replace(/[aeioun]/g, "_"))

/** Lo mismo que hace la consulta con `ilike`, para las filas que ya están en memoria. */
function coincide(item: any, palabras: string[]): boolean {
  return palabras.every((p) => {
    const patron = new RegExp(p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/_/g, "."), "i")
    return patron.test(item.nombre ?? "") || patron.test(item.codigo ?? "")
  })
}

interface Deposito {
  id: string
  nombre: string
  activo: boolean
  sucursal: string | null
}

async function depositosDe(organizationId: string, sucursalId: string | null): Promise<Deposito[]> {
  const filas = await fetchAllRows<any>("depositos", "id, nombre, activo, sucursales(nombre)", (q) => {
    const query = q.eq("organization_id", organizationId).is("deleted_at", null)
    return sucursalId ? query.eq("sucursal_id", sucursalId) : query
  })
  return filas.map((d) => ({
    id: d.id,
    nombre: d.nombre,
    activo: d.activo !== false,
    sucursal: unoDe<any>(d.sucursales)?.nombre ?? null,
  }))
}

interface StockEnDeposito {
  inventario_id: string
  deposito_id: string
  stock: number | null
  stock_reservado: number | null
}

const sumar = (filas: StockEnDeposito[], campo: "stock" | "stock_reservado") =>
  filas.reduce((s, f) => s + (Number(f[campo]) || 0), 0)

function porInventario<T extends StockEnDeposito>(filas: T[]): Map<string, T[]> {
  const mapa = new Map<string, T[]>()
  for (const f of filas) mapa.set(f.inventario_id, [...(mapa.get(f.inventario_id) ?? []), f])
  return mapa
}

/** ¿Puede ver el costo de compra? Misma regla que la pantalla Inventario. */
async function puedeVerCosto({ actor }: ContextoHerramienta): Promise<boolean> {
  const vendedores = actor.role === "VENDEDOR" ? await resolveVendedoresHabilitados(actor.organizationId) : false
  return hasInventarioAccess(actor.role, vendedores)
}

/** Productos que coinciden según el stock TOTAL de la organización, o solo por texto. */
async function buscarEnCatalogo(
  columnas: string,
  organizationId: string,
  palabras: string[],
  estado: EstadoStock | undefined,
  limite: number
): Promise<{ items: any[]; total: number }> {
  let query: any = supabaseAdmin
    .from("inventario")
    .select(columnas, { count: "exact" })
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
  for (const p of palabras) query = query.or(`nombre.ilike.%${p}%,codigo.ilike.%${p}%`)
  // bajo_stock es el campo calculado que usa el filtro de la pantalla (migración 441).
  if (estado === "stock_bajo") query = query.eq("bajo_stock", true)
  if (estado === "sin_stock") query = query.lte("stock", 0)
  if (estado) query = query.order("stock", { ascending: true })
  const { data, error, count } = await query.order("nombre", { ascending: true }).order("id", { ascending: true }).limit(limite)
  if (error) throw new Error(`inventario: ${error.message}`)
  return { items: data ?? [], total: count ?? (data ?? []).length }
}

/** Productos con stock bajo o en cero contando SOLO los depósitos de una sucursal. */
async function buscarEnSucursal(
  columnas: string,
  organizationId: string,
  depositoIds: string[],
  palabras: string[],
  estado: EstadoStock,
  limite: number
): Promise<{ items: any[]; total: number }> {
  const [filas, org] = await Promise.all([
    fetchAllRowsIn<StockEnDeposito & { inventario: any }>(
      "inventario_depositos",
      `id, inventario_id, deposito_id, stock, stock_reservado, inventario(${columnas.replace(/\s+/g, "")})`,
      "deposito_id",
      depositoIds,
      (q) => q.eq("organization_id", organizationId)
    ),
    supabaseAdmin.from("organizations").select("umbral_stock_bajo").eq("id", organizationId).single(),
  ])
  if (org.error) throw new Error(`organizations: ${org.error.message}`)
  const umbral = org.data?.umbral_stock_bajo ?? UMBRAL_DEFAULT

  const coinciden = [...porInventario(filas).values()]
    .map((suyas) => ({ item: unoDe<any>(suyas[0].inventario), stock: sumar(suyas, "stock") }))
    .filter(({ item, stock }) => {
      if (!item || item.deleted_at || !coincide(item, palabras)) return false
      return estado === "sin_stock" ? stock <= 0 : stock <= (item.stock_minimo ?? umbral)
    })
    .sort((a, b) => a.stock - b.stock || String(a.item.nombre).localeCompare(String(b.item.nombre)))
  return { items: coinciden.slice(0, limite).map((c) => c.item), total: coinciden.length }
}

export const consultarStock: Herramienta = {
  etiqueta: "Consultando el stock…",
  definicion: {
    name: "consultar_stock",
    description:
      "Busca productos y repuestos del inventario por nombre o código y devuelve el stock, lo disponible (sin lo reservado), el stock por depósito y el precio de venta. También lista los productos con stock bajo (en su mínimo o por debajo, incluye los agotados) o sin stock. Cada variante de un producto es una fila. Quien no es administrador recibe solo el stock de su sucursal (lo indica el campo alcance). El costo de compra solo viene si el usuario tiene permiso. El precio está en la moneda de cada producto. Usala para \"¿hay stock de pantalla de iPhone 13?\", \"¿cuánto sale el módulo del A52?\" o \"¿qué hay que reponer?\".",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Palabras del nombre o el código del producto. Solo las importantes, sin artículos." },
        estado: { type: "string", enum: [...ESTADOS], description: "Solo productos con stock bajo o sin stock." },
        limite: { type: "integer", description: "Cuántos productos devolver (1 a 20, por defecto 10)." },
      },
      additionalProperties: false,
    },
    strict: true,
  },

  disponible: ({ actor }) => ["ADMIN", "VENDEDOR", "TECNICO"].includes(actor.role),

  async ejecutar(input, ctx) {
    const f = inputSchema.parse(input)
    const { organizationId } = ctx.actor
    const limite = f.limite ?? 10
    const palabras = f.texto ? palabrasDe(f.texto) : []
    if (f.texto && palabras.length === 0) {
      return { datos: { encontrados: 0, mensaje: "La búsqueda no tiene letras ni números." }, filas: 0 }
    }

    const sucursalId = sucursalDeLectura(ctx)
    const [verCosto, depositos] = await Promise.all([puedeVerCosto(ctx), depositosDe(organizationId, sucursalId)])
    const alcance = sucursalId ? "Solo los depósitos de una sucursal." : "Todos los depósitos."
    // Sin depósitos no se sabe el stock: decir "0" sería inventarlo.
    if (sucursalId && depositos.length === 0) {
      return { datos: { encontrados: 0, alcance, mensaje: "La sucursal no tiene depósitos cargados: no se puede saber su stock." }, filas: 0 }
    }

    // Sin permiso, el costo ni siquiera se lee de la base.
    const columnas = verCosto ? `${COLUMNAS}, precio_compra` : COLUMNAS
    const depositoIds = depositos.map((d) => d.id)
    const buscar = (p: string[]) =>
      sucursalId && f.estado
        ? buscarEnSucursal(columnas, organizationId, depositoIds, p, f.estado, limite)
        : buscarEnCatalogo(columnas, organizationId, p, f.estado, limite)

    let { items, total } = await buscar(palabras)
    let aproximada = false
    if (total === 0 && palabras.length > 0) {
      const flexibles = sinVocales(palabras)
      // Una palabra hecha solo de vocales coincidiría con todo.
      if (flexibles.every((p) => /[^_]/.test(p))) {
        ;({ items, total } = await buscar(flexibles))
        aproximada = total > 0
      }
    }
    if (items.length === 0) {
      return { datos: { encontrados: 0, alcance, mensaje: "No hay productos que coincidan." }, filas: 0 }
    }

    const [detalle, valuacion] = await Promise.all([
      fetchAllRowsIn<StockEnDeposito>(
        "inventario_depositos",
        "id, inventario_id, deposito_id, stock, stock_reservado",
        "inventario_id",
        items.map((i) => i.id),
        (q) => q.eq("organization_id", organizationId)
      ),
      resolverContextoValuacion(organizationId, items),
    ])
    const porId = new Map(depositos.map((d) => [d.id, d]))
    // Solo los depósitos del alcance: los de otra sucursal no se suman ni se nombran.
    const stockDe = porInventario(detalle.filter((d) => porId.has(d.deposito_id)))

    const productos = items.map((i) => {
      const filas = stockDe.get(i.id) ?? []
      const stock = sucursalId ? sumar(filas, "stock") : Number(i.stock ?? 0)
      const reservado = sucursalId ? sumar(filas, "stock_reservado") : Number(i.stock_reservado ?? 0)
      const conStock = filas.filter((d) => Number(d.stock) !== 0)
      const variante = etiquetaVariante(i.atributos)
      const precioVenta = i.precio_venta != null ? Number(i.precio_venta) : null
      return {
        nombre: i.nombre,
        codigo: i.codigo,
        ...(variante && { variante }),
        categoria: i.categoria,
        ...(i.es_kit && i.tipo_kit === "VIRTUAL"
          ? { stock: "es un kit virtual: su stock depende de los componentes" }
          : { stock, disponible: Math.max(0, stock - reservado) }),
        stockMinimo: i.stock_minimo ?? null,
        depositos: conStock.slice(0, MAX_DEPOSITOS_POR_PRODUCTO).map((d) => {
          const dep = porId.get(d.deposito_id)!
          return {
            deposito: dep.activo ? dep.nombre : `${dep.nombre} (inactivo)`,
            sucursal: dep.sucursal,
            stock: Number(d.stock),
          }
        }),
        moneda: i.moneda ?? ctx.moneda,
        precioVenta,
        ...(i.moneda && {
          precioVentaEnMonedaLocal: montoLocal(precioVenta, i.moneda, valuacion) ?? "sin cotización cargada",
        }),
        ...(verCosto && { costo: i.precio_compra != null ? Number(i.precio_compra) : null }),
      }
    })

    return {
      datos: {
        total,
        mostrados: productos.length,
        alcance,
        monedaLocal: ctx.moneda,
        ...(verCosto ? { link: "/inventario" } : { costo: "sin permiso para ver costos" }),
        ...(aproximada && { aviso: "No hubo coincidencias exactas: estos productos tienen un nombre parecido." }),
        productos,
      },
      filas: productos.length,
    }
  },
}

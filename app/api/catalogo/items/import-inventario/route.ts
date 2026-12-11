import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin, STORAGE_BUCKETS, getPublicUrl } from "@/lib/supabase"
import { revalidateCatalogo } from "@/lib/catalogo/revalidate"
import { z } from "zod"

const importSchema = z.object({
  inventarioIds: z.array(z.string()).min(1).max(500),
  categoriaId: z.string().nullable().optional(),
  activo: z.boolean().optional(),
  destacado: z.boolean().optional(),
})

// Fotos por producto que se traen del inventario (la principal primero).
const MAX_FOTOS_POR_ITEM = 5
const COPIAS_EN_PARALELO = 6

type FotoInventario = { inventario_id: string; path: string | null; es_principal: boolean; orden: number }

/**
 * Copia una foto del bucket de inventario al del catálogo. Se copia (no se
 * reusa la URL) porque borrar la foto en inventario borra el archivo, y el
 * catálogo quedaría con la imagen rota. Devuelve la URL pública o null.
 */
async function copiarFotoAlCatalogo(orgId: string, path: string): Promise<string | null> {
  const ext = (path.split(".").pop() || "jpg").toLowerCase().slice(0, 5)
  const destino = `${orgId}/inv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FOTOS_INVENTARIO)
    .copy(path, destino, { destinationBucket: STORAGE_BUCKETS.CATALOGO })
  if (error) {
    console.error("No se pudo copiar la foto de inventario al catálogo:", path, error)
    return null
  }
  return getPublicUrl(STORAGE_BUCKETS.CATALOGO, destino)
}

/** Corre las tareas de a `n` a la vez, conservando el orden de los resultados. */
async function enParalelo<T>(tareas: (() => Promise<T>)[], n: number): Promise<T[]> {
  const res: T[] = new Array(tareas.length)
  let i = 0
  const worker = async () => {
    while (i < tareas.length) {
      const k = i++
      res[k] = await tareas[k]()
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, tareas.length) }, worker))
  return res
}

export async function POST(req: Request) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error

  const body = await req.json()
  const parsed = importSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos", details: parsed.error.flatten() }, { status: 400 })
  }

  const orgId = auth.organizationId!
  const { inventarioIds, categoriaId, activo, destacado } = parsed.data

  // Validar categoria pertenece al tenant
  if (categoriaId) {
    const { data: cat } = await supabaseAdmin
      .from("catalogo_categorias")
      .select("id")
      .eq("id", categoriaId)
      .eq("organization_id", orgId)
      .maybeSingle()
    if (!cat) return NextResponse.json({ error: "Categoría no encontrada" }, { status: 400 })
  }

  // Cargar items de inventario (validando pertenencia al tenant)
  const { data: inv, error: invErr } = await supabaseAdmin
    .from("inventario")
    .select("id, nombre, descripcion, precio_venta, moneda, imagen_path")
    .in("id", inventarioIds)
    .eq("organization_id", orgId)

  if (invErr) return NextResponse.json({ error: invErr.message }, { status: 500 })
  if (!inv || inv.length === 0) {
    return NextResponse.json({ error: "No se encontraron items de inventario" }, { status: 400 })
  }

  // Saltar los que ya tienen catalogo item linkeado
  const { data: yaCatalogados } = await supabaseAdmin
    .from("catalogo_items")
    .select("inventario_id")
    .eq("organization_id", orgId)
    .in("inventario_id", inv.map((i) => i.id))

  const yaSet = new Set((yaCatalogados ?? []).map((y) => y.inventario_id).filter(Boolean) as string[])
  const aImportar = inv.filter((i) => !yaSet.has(i.id))

  if (aImportar.length === 0) {
    return NextResponse.json({
      ok: true,
      creados: 0,
      saltados: inv.length,
      mensaje: "Todos los items seleccionados ya están en el catálogo",
    })
  }

  // Calcular orden inicial: max actual + 1, incrementando por item
  const { data: maxOrden } = await supabaseAdmin
    .from("catalogo_items")
    .select("orden")
    .eq("organization_id", orgId)
    .order("orden", { ascending: false })
    .limit(1)
    .maybeSingle()

  let nextOrden = (maxOrden?.orden ?? -1) + 1

  // The public catalog has no currency: a price in USD/EUR copied as is would be shown (and quoted)
  // as local. A foreign-currency item comes in without a price ("consultar"), which the public
  // quote refuses to price, until the catalog supports currencies.
  const enDivisa = (it: { moneda?: string | null }) => it.moneda != null
  const sinPrecioPorDivisa = aImportar.filter(enDivisa).length

  // Fotos: la galería del inventario (principal primero) o, en productos
  // viejos sin galería, la imagen única.
  const { data: galeria } = await supabaseAdmin
    .from("inventario_imagenes")
    .select("inventario_id, path, es_principal, orden")
    .eq("organization_id", orgId)
    .in("inventario_id", aImportar.map((i) => i.id))
    .order("es_principal", { ascending: false })
    .order("orden", { ascending: true })

  const pathsPorItem = new Map<string, string[]>()
  for (const f of (galeria ?? []) as FotoInventario[]) {
    if (!f.path) continue
    const lista = pathsPorItem.get(f.inventario_id) ?? []
    if (lista.length < MAX_FOTOS_POR_ITEM && !lista.includes(f.path)) lista.push(f.path)
    pathsPorItem.set(f.inventario_id, lista)
  }
  for (const it of aImportar) {
    const path = (it as { imagen_path?: string | null }).imagen_path
    if (!pathsPorItem.has(it.id) && path) pathsPorItem.set(it.id, [path])
  }

  const copias = Array.from(pathsPorItem.entries()).flatMap(([invId, paths]) =>
    paths.map((path) => ({ invId, path }))
  )
  const urls = await enParalelo(
    copias.map((c) => () => copiarFotoAlCatalogo(orgId, c.path)),
    COPIAS_EN_PARALELO
  )
  const fotosPorItem = new Map<string, string[]>()
  copias.forEach((c, k) => {
    const url = urls[k]
    if (!url) return
    fotosPorItem.set(c.invId, [...(fotosPorItem.get(c.invId) ?? []), url])
  })

  const rows = aImportar.map((it) => ({
    organization_id: orgId,
    tipo: "PRODUCTO" as const,
    nombre: it.nombre,
    descripcion: it.descripcion ?? null,
    categoria_id: categoriaId ?? null,
    inventario_id: it.id,
    precio: enDivisa(it) || it.precio_venta == null ? null : Number(it.precio_venta),
    precio_hasta: null,
    imagen_url: fotosPorItem.get(it.id)?.[0] ?? null,
    imagenes: fotosPorItem.get(it.id)?.slice(1) ?? [],
    etiquetas: [],
    stock: null, // null = source of truth en inventario via inventario_id
    destacado: destacado ?? false,
    activo: activo ?? false, // por defecto inactivo para revisión
    orden: nextOrden++,
  }))

  const { data: creados, error: insertErr } = await supabaseAdmin
    .from("catalogo_items")
    .insert(rows)
    .select("id")

  if (insertErr) return NextResponse.json({ error: insertErr.message }, { status: 500 })

  await revalidateCatalogo(auth.organizationId!)
  return NextResponse.json({
    ok: true,
    creados: creados?.length ?? 0,
    saltados: inv.length - aImportar.length,
    sinPrecioPorDivisa,
    conFoto: aImportar.filter((it) => fotosPorItem.has(it.id)).length,
  })
}

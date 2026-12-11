import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { revalidateCatalogo } from "@/lib/catalogo/revalidate"

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error
  const { id } = await params
  const orgId = auth.organizationId!

  const { data: original, error: fetchErr } = await supabaseAdmin
    .from("catalogo_items")
    .select("*")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle()

  if (fetchErr) return NextResponse.json({ error: fetchErr.message }, { status: 500 })
  if (!original) return NextResponse.json({ error: "Item no encontrado" }, { status: 404 })

  const { data: maxOrden } = await supabaseAdmin
    .from("catalogo_items")
    .select("orden")
    .eq("organization_id", orgId)
    .order("orden", { ascending: false })
    .limit(1)
    .maybeSingle()

  const nextOrden = (maxOrden?.orden ?? -1) + 1

  // Limitar nombre tras añadir sufijo (DB caps a 160; ajuste defensivo)
  const baseNombre = original.nombre.slice(0, 150)
  const nombreCopia = `${baseNombre} (copia)`

  const { id: _id, created_at: _ca, updated_at: _ua, ...rest } = original

  const { data: nuevo, error } = await supabaseAdmin
    .from("catalogo_items")
    .insert({
      ...rest,
      nombre: nombreCopia,
      orden: nextOrden,
      destacado: false,
      activo: false, // duplicado nace inactivo para revisar antes de publicar
    })
    .select("*")
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Las variantes también se copian: antes la copia de un producto con talles o
  // colores salía sin ninguno y había que cargarlos de nuevo a mano. Si falla,
  // se borra la copia para no dejar un producto a medias.
  const { data: variantes, error: varErr } = await supabaseAdmin
    .from("catalogo_variantes")
    .select("etiqueta, sku, precio, stock, imagen_url, activo, orden")
    .eq("item_id", id)
    .eq("organization_id", orgId)
  if (!varErr && variantes && variantes.length > 0) {
    const { error: insErr } = await supabaseAdmin
      .from("catalogo_variantes")
      .insert(variantes.map((v) => ({ ...v, organization_id: orgId, item_id: nuevo.id })))
    if (insErr) {
      await supabaseAdmin.from("catalogo_items").delete().eq("id", nuevo.id).eq("organization_id", orgId)
      return NextResponse.json({ error: "No se pudieron copiar las variantes" }, { status: 500 })
    }
  } else if (varErr) {
    await supabaseAdmin.from("catalogo_items").delete().eq("id", nuevo.id).eq("organization_id", orgId)
    return NextResponse.json({ error: "No se pudieron leer las variantes" }, { status: 500 })
  }

  await revalidateCatalogo(orgId, { itemId: nuevo?.id })
  return NextResponse.json({ item: nuevo }, { status: 201 })
}

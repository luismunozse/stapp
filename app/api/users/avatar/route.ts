import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { uploadAvatar, deleteAvatar } from "@/lib/storage"
import { detectImageMime } from "@/lib/image-magic-bytes"

const MAX_SIZE = 2 * 1024 * 1024 // 2MB

// GET - Obtener avatar del usuario actual
export async function GET() {
  const { error, userId, organizationId } = await requireAuth()
  if (error) return error

  const { data } = await supabaseAdmin
    .from("users")
    .select("avatar_url, nombre")
    .eq("id", userId!)
    .eq("organization_id", organizationId!)
    .single()

  return NextResponse.json({
    avatar_url: data?.avatar_url || null,
    nombre: data?.nombre || "",
  })
}

// POST - Subir avatar
export async function POST(request: Request) {
  const { error, userId, organizationId } = await requireAuth()
  if (error) return error

  try {
    const formData = await request.formData()
    const file = formData.get("file") as File | null

    if (!file) {
      return NextResponse.json({ error: "No se proporcionó archivo" }, { status: 400 })
    }

    if (file.size > MAX_SIZE) {
      return NextResponse.json(
        { error: "El archivo excede el límite de 2MB" },
        { status: 400 }
      )
    }

    // `file.type` lo declara el navegador: el tipo real sale de los bytes, y
    // es el que se guarda como Content-Type en el bucket público.
    const buffer = Buffer.from(await file.arrayBuffer())
    const mime = detectImageMime(buffer)
    if (!mime) {
      return NextResponse.json(
        { error: "Tipo de archivo no permitido. Use JPG, PNG o WebP" },
        { status: 400 }
      )
    }

    const { url } = await uploadAvatar(organizationId!, userId!, buffer, mime)

    // Guardar URL en la base de datos
    const { error: updateError } = await supabaseAdmin
      .from("users")
      .update({ avatar_url: url })
      .eq("id", userId!)
    if (updateError) throw updateError

    return NextResponse.json({ avatar_url: url })
  } catch (err) {
    console.error("Error uploading avatar:", err)
    return NextResponse.json({ error: "Error al subir avatar" }, { status: 500 })
  }
}

// DELETE - Eliminar avatar
export async function DELETE() {
  const { error, userId, organizationId } = await requireAuth()
  if (error) return error

  try {
    await deleteAvatar(organizationId!, userId!)

    const { error: updateError } = await supabaseAdmin
      .from("users")
      .update({ avatar_url: null })
      .eq("id", userId!)
    if (updateError) throw updateError

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error("Error deleting avatar:", err)
    return NextResponse.json({ error: "Error al eliminar avatar" }, { status: 500 })
  }
}

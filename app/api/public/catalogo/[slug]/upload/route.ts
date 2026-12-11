import { NextResponse } from "next/server"
import { supabaseAdmin, STORAGE_BUCKETS, getPublicUrl } from "@/lib/supabase"
import { rateLimitDb } from "@/lib/rate-limit-db"
import { detectImageMime } from "@/lib/image-magic-bytes"
import crypto from "node:crypto"
import { catalogoOrgHash } from "@/lib/account-deletion/storage"

const ALLOWED = ["image/jpeg", "image/png", "image/webp"]
const MAX_BYTES = 4 * 1024 * 1024
const MAX_FILES_HINT = 3

/** IP del comprador: x-vercel-forwarded-for lo pone el CDN; el resto es fallback local. */
function clientIp(req: Request): string {
  return (
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  )
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params

  if (!slug || !/^[a-z0-9]([a-z0-9-]{1,48}[a-z0-9])?$/.test(slug)) {
    return NextResponse.json({ error: "Slug inválido" }, { status: 400 })
  }

  const { data: config } = await supabaseAdmin
    .from("catalogo_config")
    .select("organization_id, activo")
    .eq("slug", slug)
    .maybeSingle()

  if (!config || !config.activo) {
    return NextResponse.json({ error: "Catálogo no disponible" }, { status: 404 })
  }

  // Después de validar el catálogo, para no crear contadores de slugs falsos.
  // Límites guardados en la base (compartidos entre instancias; el anterior
  // vivía en memoria y cada instancia tenía su propio contador) y con la IP que
  // pone el CDN, que el cliente no puede falsear. Por minuto alcanza para 3
  // fotos × 2 productos; por día corta el llenado del bucket desde una IP, y
  // el tope por catálogo lo corta aunque las subidas vengan de muchas IPs.
  const ip = clientIp(req)
  const limites: Array<[string, number, number, string]> = [
    [`catupload:min:${slug}:${ip}`, 6, 60, "Demasiadas subidas. Esperá un minuto."],
    [`catupload:dia:${slug}:${ip}`, 40, 24 * 60 * 60, "Llegaste al máximo de fotos por hoy."],
    [`catupload:slug:${slug}`, 500, 24 * 60 * 60, "El catálogo no acepta más fotos por hoy."],
  ]
  for (const [key, max, ventana, mensaje] of limites) {
    if (!(await rateLimitDb(key, max, ventana))) {
      return NextResponse.json({ error: mensaje }, { status: 429, headers: { "Retry-After": String(ventana) } })
    }
  }

  let formData: FormData
  try {
    formData = await req.formData()
  } catch {
    return NextResponse.json({ error: "Form data inválida" }, { status: 400 })
  }

  const file = formData.get("file") as File | null
  if (!file) return NextResponse.json({ error: "No se envió archivo" }, { status: 400 })

  if (!ALLOWED.includes(file.type)) {
    return NextResponse.json({ error: "Solo JPG, PNG o WEBP" }, { status: 400 })
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Archivo supera 4MB" }, { status: 400 })
  }

  const buffer = Buffer.from(await file.arrayBuffer())

  // Validar magic bytes: el header Content-Type del cliente es spoofeable.
  // Si los primeros bytes no matchean PNG/JPEG/WEBP rechazamos.
  const realMime = detectImageMime(buffer)
  if (!realMime) {
    return NextResponse.json({ error: "Archivo no es una imagen válida" }, { status: 400 })
  }
  if (realMime !== file.type) {
    return NextResponse.json({ error: "Tipo de archivo no coincide con el contenido" }, { status: 400 })
  }

  // Path randomizado: no exponemos organization_id como segmento del path
  // (era discoverable en cada URL pública). Bucket sigue siendo público
  // hoy — TODO: migrar a bucket privado con signed URLs.
  const ext = realMime === "image/jpeg" ? "jpg" : realMime === "image/png" ? "png" : "webp"
  const orgHash = catalogoOrgHash(config.organization_id)
  const rand = crypto.randomBytes(16).toString("hex")
  const path = `${orgHash}/cotizacion-publica/${Date.now()}-${rand}.${ext}`

  const { error: uploadError } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.CATALOGO)
    .upload(path, buffer, { contentType: realMime, upsert: false })

  if (uploadError) {
    console.error("Error subiendo adjunto catálogo público:", uploadError)
    return NextResponse.json({ error: "Error al subir archivo" }, { status: 500 })
  }

  const url = getPublicUrl(STORAGE_BUCKETS.CATALOGO, path)
  return NextResponse.json({ url, maxFiles: MAX_FILES_HINT })
}

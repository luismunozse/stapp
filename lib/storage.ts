import { supabaseAdmin, STORAGE_BUCKETS } from "./supabase"
import { v4 as uuidv4 } from "uuid"

interface UploadResult {
  url: string
  path: string
}

/**
 * Subir foto de una orden
 * Path: fotos-ordenes/{orgId}/{ordenId}/{uuid}.{ext}
 */
export async function uploadOrderPhoto(
  orgId: string,
  ordenId: string,
  file: Buffer | Blob,
  mime: string,
  originalName?: string
): Promise<UploadResult> {
  const ext = getExtensionFromMime(mime)
  const fileName = `${uuidv4()}.${ext}`
  const path = `${orgId}/${ordenId}/${fileName}`

  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FOTOS_ORDENES)
    .upload(path, file, {
      contentType: mime,
      upsert: false,
    })

  if (error) {
    throw new Error(`Error uploading photo: ${error.message}`)
  }

  const { data: urlData } = supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FOTOS_ORDENES)
    .getPublicUrl(path)

  return {
    url: urlData.publicUrl,
    path,
  }
}

/**
 * Subir foto de un reclamo de garantía (migración 444). Mismo bucket privado
 * que las fotos de orden, con el prefijo de la org primero (firmarCampo lo exige).
 * Path: fotos-ordenes/{orgId}/reclamos/{reclamoId}/{uuid}.{ext}
 */
export async function uploadReclamoPhoto(
  orgId: string,
  reclamoId: string,
  file: Buffer | Blob,
  mime: string
): Promise<UploadResult> {
  const ext = getExtensionFromMime(mime)
  const path = `${orgId}/reclamos/${reclamoId}/${uuidv4()}.${ext}`

  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FOTOS_ORDENES)
    .upload(path, file, { contentType: mime, upsert: false })

  if (error) {
    throw new Error(`Error uploading photo: ${error.message}`)
  }

  const { data: urlData } = supabaseAdmin.storage.from(STORAGE_BUCKETS.FOTOS_ORDENES).getPublicUrl(path)
  return { url: urlData.publicUrl, path }
}

/**
 * Subir imagen de un item de inventario
 * Path: fotos-inventario/{orgId}/{itemId}/{uuid}.{ext}
 */
export async function uploadInventarioImage(
  orgId: string,
  itemId: string,
  file: Buffer | Blob,
  mime: string
): Promise<UploadResult> {
  const ext = getExtensionFromMime(mime)
  const fileName = `${uuidv4()}.${ext}`
  const path = `${orgId}/${itemId}/${fileName}`

  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FOTOS_INVENTARIO)
    .upload(path, file, {
      contentType: mime,
      upsert: false,
    })

  if (error) {
    throw new Error(`Error uploading inventario image: ${error.message}`)
  }

  const { data: urlData } = supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FOTOS_INVENTARIO)
    .getPublicUrl(path)

  return {
    url: urlData.publicUrl,
    path,
  }
}

/**
 * Eliminar imagen de inventario por path exacto.
 * Se usa al reemplazar la imagen de un item o al borrarlo físicamente.
 */
export async function deleteInventarioImage(path: string): Promise<void> {
  if (!path) return
  await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FOTOS_INVENTARIO)
    .remove([path])
    .catch((err) => {
      console.error("Error deleting inventario image:", err)
    })
}

/**
 * Subir logo de organización
 * Path: logos/{orgId}/logo.{ext}
 */
export async function uploadLogo(
  orgId: string,
  file: Buffer | Blob,
  mime: string
): Promise<UploadResult> {
  const ext = getExtensionFromMime(mime)
  const path = `${orgId}/logo.${ext}`

  // Intentar eliminar el logo anterior si existe
  await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.LOGOS)
    .remove([path])
    .catch(() => {}) // Ignorar errores si no existe

  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.LOGOS)
    .upload(path, file, {
      contentType: mime,
      upsert: true,
    })

  if (error) {
    throw new Error(`Error uploading logo: ${error.message}`)
  }

  const { data: urlData } = supabaseAdmin.storage
    .from(STORAGE_BUCKETS.LOGOS)
    .getPublicUrl(path)

  return {
    url: urlData.publicUrl,
    path,
  }
}

/**
 * Subir firma digital
 * Path: firmas/{orgId}/{entityType}/{entityId}/{uuid}.png
 */
export async function uploadSignature(
  orgId: string,
  entityType: "cotizacion" | "checklist",
  entityId: string,
  file: Buffer | Blob
): Promise<UploadResult> {
  const fileName = `${uuidv4()}.png`
  const path = `${orgId}/${entityType}/${entityId}/${fileName}`

  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FIRMAS)
    .upload(path, file, {
      contentType: "image/png",
      upsert: false,
    })

  if (error) {
    throw new Error(`Error uploading signature: ${error.message}`)
  }

  const { data: urlData } = supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FIRMAS)
    .getPublicUrl(path)

  return {
    url: urlData.publicUrl,
    path,
  }
}

/**
 * Crear bucket csv-imports si no existe. Idempotente.
 * Migration 012 lo crea via SQL, pero entornos donde no se aplicó
 * (dev fresh, branch nuevo) lo necesitan en runtime.
 */
async function ensureCsvImportsBucket(): Promise<void> {
  const { data } = await supabaseAdmin.storage.getBucket(STORAGE_BUCKETS.CSV_IMPORTS)
  if (data) return

  const { error } = await supabaseAdmin.storage.createBucket(STORAGE_BUCKETS.CSV_IMPORTS, {
    public: false,
    fileSizeLimit: 5 * 1024 * 1024,
    allowedMimeTypes: [
      'text/csv',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ],
  })
  // Race: si otro request lo creó entre getBucket y createBucket, ignorar
  if (error && !/already exists|duplicate/i.test(error.message)) {
    throw new Error(`Error creating csv-imports bucket: ${error.message}`)
  }
}

/**
 * Subir archivo de importación (CSV/Excel)
 * Path: csv-imports/{orgId}/{uuid}.{ext}
 */
export async function uploadImportFile(
  orgId: string,
  file: Buffer | Blob,
  mime: string,
  originalName: string
): Promise<UploadResult> {
  await ensureCsvImportsBucket()

  const ext = mime.includes('csv') ? 'csv' : 'xlsx'
  const fileName = `${uuidv4()}.${ext}`
  const path = `${orgId}/${fileName}`

  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.CSV_IMPORTS)
    .upload(path, file, {
      contentType: mime,
      upsert: false,
    })

  if (error) {
    throw new Error(`Error uploading import file: ${error.message}`)
  }

  const { data: urlData } = supabaseAdmin.storage
    .from(STORAGE_BUCKETS.CSV_IMPORTS)
    .getPublicUrl(path)

  return {
    url: urlData.publicUrl,
    path,
  }
}

/**
 * Eliminar archivo de storage
 */
export async function deleteFile(
  bucket: keyof typeof STORAGE_BUCKETS,
  path: string
): Promise<void> {
  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS[bucket])
    .remove([path])

  if (error) {
    console.error(`Error deleting file from ${bucket}:`, error)
    // No lanzar error, solo log (el archivo puede no existir)
  }
}

/**
 * Eliminar todas las fotos de una orden
 */
export async function deleteOrderPhotos(
  orgId: string,
  ordenId: string
): Promise<void> {
  const folderPath = `${orgId}/${ordenId}`

  // Listar archivos en la carpeta
  const { data: files } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.FOTOS_ORDENES)
    .list(folderPath)

  if (files && files.length > 0) {
    const paths = files.map(f => `${folderPath}/${f.name}`)
    await supabaseAdmin.storage
      .from(STORAGE_BUCKETS.FOTOS_ORDENES)
      .remove(paths)
  }
}

/**
 * Eliminar logo de organización
 */
export async function deleteLogo(orgId: string): Promise<void> {
  const folderPath = orgId

  const { data: files } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.LOGOS)
    .list(folderPath)

  if (files && files.length > 0) {
    const paths = files.map(f => `${folderPath}/${f.name}`)
    await supabaseAdmin.storage
      .from(STORAGE_BUCKETS.LOGOS)
      .remove(paths)
  }
}

/**
 * Subir adjunto de mensaje de soporte
 * Path: soporte-attachments/{ticketId}/{messageId}/{uuid}.{ext}
 */
export async function uploadSupportMessageAttachment(
  ticketId: string,
  messageId: string,
  file: Buffer | Blob,
  mime: string
): Promise<UploadResult> {
  const ext = getExtensionFromMime(mime)
  const fileName = `${uuidv4()}.${ext}`
  const path = `${ticketId}/${messageId}/${fileName}`

  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.SOPORTE_ATTACHMENTS)
    .upload(path, file, {
      contentType: mime,
      upsert: false,
    })

  if (error) {
    throw new Error(`Error uploading support attachment: ${error.message}`)
  }

  const { data: urlData } = supabaseAdmin.storage
    .from(STORAGE_BUCKETS.SOPORTE_ATTACHMENTS)
    .getPublicUrl(path)

  return {
    url: urlData.publicUrl,
    path,
  }
}

/**
 * Subir avatar de usuario
 * Path: avatars/{orgId}/{userId}.{ext}
 */
export async function uploadAvatar(
  orgId: string,
  userId: string,
  file: Buffer | Blob,
  mime: string
): Promise<UploadResult> {
  const ext = getExtensionFromMime(mime)
  const path = `${orgId}/${userId}.${ext}`

  // Eliminar avatar anterior si existe (puede tener otra extensión)
  const { data: existing } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.AVATARS)
    .list(orgId, { search: userId })

  if (existing && existing.length > 0) {
    const paths = existing.map(f => `${orgId}/${f.name}`)
    await supabaseAdmin.storage
      .from(STORAGE_BUCKETS.AVATARS)
      .remove(paths)
  }

  const { error } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.AVATARS)
    .upload(path, file, {
      contentType: mime,
      upsert: true,
    })

  if (error) {
    throw new Error(`Error uploading avatar: ${error.message}`)
  }

  const { data: urlData } = supabaseAdmin.storage
    .from(STORAGE_BUCKETS.AVATARS)
    .getPublicUrl(path)

  return {
    url: urlData.publicUrl,
    path,
  }
}

/**
 * Eliminar avatar de usuario
 */
export async function deleteAvatar(orgId: string, userId: string): Promise<void> {
  const { data: files } = await supabaseAdmin.storage
    .from(STORAGE_BUCKETS.AVATARS)
    .list(orgId, { search: userId })

  if (files && files.length > 0) {
    const paths = files.map(f => `${orgId}/${f.name}`)
    await supabaseAdmin.storage
      .from(STORAGE_BUCKETS.AVATARS)
      .remove(paths)
  }
}

/**
 * Obtener extensión de archivo desde MIME type
 */
function getExtensionFromMime(mime: string): string {
  const mimeToExt: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
  }
  return mimeToExt[mime] || "bin"
}

/**
 * Convertir base64 a Buffer (para migración de datos existentes)
 */
export function base64ToBuffer(base64: string): Buffer {
  return Buffer.from(base64, "base64")
}

/**
 * Convertir Data URL a Buffer y MIME
 */
export function dataUrlToBuffer(dataUrl: string): { buffer: Buffer; mime: string } {
  const matches = dataUrl.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/)
  if (!matches || matches.length !== 3) {
    throw new Error("Invalid data URL")
  }
  return {
    mime: matches[1],
    buffer: Buffer.from(matches[2], "base64"),
  }
}

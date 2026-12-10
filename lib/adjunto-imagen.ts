import { detectImageMime, type DetectedImageMime } from "@/lib/image-magic-bytes"

/**
 * Imágenes que llegan en base64 dentro de un JSON (adjuntos de soporte).
 *
 * El tipo que declara el cliente no se usa para nada: se guardaba tal cual como
 * Content-Type en un bucket público, así que con `image/svg+xml` (o `text/html`)
 * se subía un documento con scripts servido desde el dominio de Storage. El
 * tipo real sale de los primeros bytes y solo se aceptan JPEG, PNG y WebP.
 */

export const MAX_ADJUNTO_BYTES = 5 * 1024 * 1024
/** Largo máximo del base64 de un adjunto (4 caracteres cada 3 bytes, más el prefijo `data:`). */
export const MAX_ADJUNTO_BASE64 = Math.ceil(MAX_ADJUNTO_BYTES / 3) * 4 + 100

export const EXTENSION_POR_MIME: Record<DetectedImageMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
}

export type AdjuntoImagen = { buffer: Buffer; mime: DetectedImageMime; ext: string }

/**
 * Decodifica un data URL (o base64 pelado) y devuelve la imagen con su tipo
 * real, o un mensaje de error para mostrarle al usuario.
 */
export function decodificarAdjuntoImagen(data: string): AdjuntoImagen | { error: string } {
  const base64 = data.replace(/^data:[^;,]*;base64,/, "")
  const buffer = Buffer.from(base64, "base64")
  if (buffer.length === 0) return { error: "La imagen adjunta está vacía o dañada" }
  if (buffer.length > MAX_ADJUNTO_BYTES) return { error: "Cada imagen puede pesar hasta 5 MB" }
  const mime = detectImageMime(buffer)
  if (!mime) return { error: "Las imágenes tienen que ser JPG, PNG o WebP" }
  return { buffer, mime, ext: EXTENSION_POR_MIME[mime] }
}

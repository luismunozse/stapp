// Subida de imágenes del catálogo desde el navegador.
//
// Las fotos de celular pesan 3–12 MB y el endpoint acepta hasta 4 MB (Vercel
// corta el body en 4,5 MB con un 413 que no es JSON). Por eso SIEMPRE se achica
// la imagen antes de mandarla, igual que hacen inventario y órdenes.
import { compressImage } from "@/lib/image-compression"

export const CATALOGO_UPLOAD_MAX_BYTES = 4 * 1024 * 1024

export type UsoImagenCatalogo = "producto" | "banner"

const PERFIL: Record<UsoImagenCatalogo, { maxSizeMB: number; maxWidthOrHeight: number }> = {
  producto: { maxSizeMB: 0.6, maxWidthOrHeight: 1600 },
  banner: { maxSizeMB: 0.9, maxWidthOrHeight: 2000 },
}

const TIPOS_SERVIDOR = ["image/jpeg", "image/png", "image/webp"]
const EXT_IMAGEN = /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i

function pareceImagen(file: File): boolean {
  // Algunos selectores de Android entregan el archivo sin tipo MIME.
  return file.type.startsWith("image/") || (file.type === "" && EXT_IMAGEN.test(file.name))
}

function esHeic(file: File): boolean {
  return /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)
}

/** Deja la imagen lista para subir: achicada y en un formato que el servidor acepta. */
export async function prepararImagenCatalogo(file: File, uso: UsoImagenCatalogo = "producto"): Promise<File> {
  if (!pareceImagen(file)) {
    throw new Error("El archivo no es una imagen. Elegí una foto JPG, PNG o WEBP.")
  }

  // PNG y WEBP se respetan (transparencia); todo lo demás sale como JPEG.
  const destino = file.type === "image/png" || file.type === "image/webp" ? file.type : "image/jpeg"
  const origen = file.type === destino ? file : new File([file], file.name, { type: destino })

  // compressImage no toca las imágenes que ya son livianas. Si hay que cambiar
  // el formato (HEIC, GIF, sin tipo...) se baja el tope para forzar el re-encode.
  const hayQueConvertir = file.type !== destino
  const perfil = PERFIL[uso]
  const maxSizeMB = hayQueConvertir
    ? Math.min(perfil.maxSizeMB, Math.max(origen.size - 1, 1) / (1024 * 1024))
    : perfil.maxSizeMB

  let lista = await compressImage(origen, { ...perfil, maxSizeMB })

  // compressImage devuelve el original si no pudo procesarlo.
  if (hayQueConvertir && lista === origen) {
    throw new Error(
      esHeic(file)
        ? "Tu celular guardó la foto en formato HEIC y este navegador no puede leerlo. Sacala desde el botón Tomar foto o mandala como JPG."
        : "No pudimos leer esa imagen. Probá con una foto JPG, PNG o WEBP."
    )
  }
  if (!TIPOS_SERVIDOR.includes(lista.type)) {
    lista = new File([lista], lista.name, { type: destino })
  }
  if (lista.size > CATALOGO_UPLOAD_MAX_BYTES) {
    throw new Error("La foto es demasiado pesada y no se pudo achicar. Probá con otra imagen.")
  }
  return lista
}

/** Achica y sube una imagen del catálogo. Devuelve la URL pública. */
export async function subirImagenCatalogo(file: File, uso: UsoImagenCatalogo = "producto"): Promise<string> {
  const lista = await prepararImagenCatalogo(file, uso)

  const fd = new FormData()
  fd.append("file", lista)

  let res: Response
  try {
    res = await fetch("/api/catalogo/upload", { method: "POST", body: fd })
  } catch {
    throw new Error("No se pudo subir la foto. Revisá tu conexión e intentá de nuevo.")
  }

  // Un 413 del proxy o una sesión vencida no responden JSON.
  const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null
  if (!res.ok || !data?.url) {
    if (res.status === 413) throw new Error("La foto es demasiado pesada. Probá con otra imagen.")
    if (res.status === 401) throw new Error("Tu sesión venció. Volvé a iniciar sesión.")
    if (res.status === 403) throw new Error(data?.error || "Solo un administrador puede subir fotos al catálogo.")
    throw new Error(data?.error || "No se pudo subir la foto. Intentá de nuevo.")
  }
  return data.url
}

/** Convierte la foto que devuelve la cámara nativa (data URL) en un File. */
export async function dataUrlAFile(dataUrl: string, nombre = "foto.jpg"): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob()
  return new File([blob], nombre, { type: blob.type || "image/jpeg" })
}

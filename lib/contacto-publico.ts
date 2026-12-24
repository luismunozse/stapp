import { normalizarWhatsAppCatalogo } from "@/lib/catalogo/whatsapp"

type DatosTaller = { telefono?: string | null; direccion?: string | null; pais?: string | null } | null | undefined
type DatosSucursal = { telefono?: string | null; direccion?: string | null; deleted_at?: string | null } | null | undefined

const limpio = (v: string | null | undefined) => v?.trim() || null

/**
 * Contacto que ve el cliente final en el seguimiento y el presupuesto: el de la
 * sucursal de la orden y, si le falta un dato, el de la organización.
 * `whatsapp` son los dígitos con código de país, o null si a ese número no se
 * le puede escribir.
 */
export function contactoPublico(org: DatosTaller, sucursal?: DatosSucursal) {
  const suc = sucursal && !sucursal.deleted_at ? sucursal : null
  return {
    telefono: limpio(suc?.telefono) ?? limpio(org?.telefono),
    direccion: limpio(suc?.direccion) ?? limpio(org?.direccion),
    whatsapp:
      normalizarWhatsAppCatalogo(suc?.telefono, org?.pais) ?? normalizarWhatsAppCatalogo(org?.telefono, org?.pais),
  }
}

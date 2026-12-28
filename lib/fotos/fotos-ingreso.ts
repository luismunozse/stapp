import { supabaseAdmin } from "@/lib/supabase"
import { base64ToBuffer, uploadOrderPhoto } from "@/lib/storage"

export interface FotoIngreso {
  data: string
  mime: string
  tipo?: string
  descripcion?: string | null
}

/**
 * Guarda las fotos que vinieron con el alta de una orden. Una que falla no
 * deshace la orden ni frena a las demás, pero se cuenta: quien la cargó tiene
 * que enterarse mientras todavía tiene el equipo adelante.
 */
export async function guardarFotosIngreso(
  organizationId: string,
  ordenId: string,
  fotos: FotoIngreso[] | null | undefined
): Promise<{ noGuardadas: number }> {
  let noGuardadas = 0
  for (const foto of fotos ?? []) {
    try {
      const buffer = base64ToBuffer(foto.data)
      const { url, path } = await uploadOrderPhoto(organizationId, ordenId, buffer, foto.mime)
      const { error } = await supabaseAdmin.from("fotos_orden").insert({
        orden_id: ordenId,
        url,
        storage_path: path,
        mime: foto.mime,
        size: buffer.length,
        descripcion: foto.descripcion || null,
        tipo: foto.tipo || "INGRESO",
      })
      if (error) throw error
    } catch (err) {
      console.error("Error uploading photo:", err)
      noGuardadas++
    }
  }
  return { noGuardadas }
}

import type { z } from "zod"
import { supabaseAdmin } from "@/lib/supabase"
import { tecnicoAsignable } from "@/lib/sucursal-ordenes"
import { buscarVariante, leerVariantes } from "@/lib/servicios/variantes"
import { DEFAULT_TIMEZONE, todayInTimeZone } from "@/lib/timezone"
import type { mantenimientoEditSchema } from "./mantenimiento"

export async function hoyEnElTaller(organizationId: string): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from("organizations")
    .select("zona_horaria")
    .eq("id", organizationId)
    .single()
  if (error) throw error
  return todayInTimeZone(data?.zona_horaria || DEFAULT_TIMEZONE)
}

/** Las dos columnas van juntas: el día elegido no se deduce después de la fecha. */
export function columnasFecha(proximaFecha: string) {
  return { proxima_fecha: proximaFecha, dia_del_mes: Number(proximaFecha.slice(8)) }
}

/**
 * Columnas a guardar menos la fecha, o el mensaje para responder 400. Servicio y técnico tienen
 * que ser del taller: se escribe con service_role y la FK sola no lo impide.
 */
export async function columnasMantenimiento(
  organizationId: string,
  sucursalId: string | null,
  data: z.infer<typeof mantenimientoEditSchema>
): Promise<{ error: string } | { columnas: Record<string, unknown> }> {
  const { data: servicio, error: servicioError } = await supabaseAdmin
    .from("servicios")
    .select("id, moneda, variantes")
    .eq("id", data.servicioId)
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
    .maybeSingle()
  if (servicioError) throw servicioError
  if (!servicio) return { error: "Ese servicio ya no está en tu lista" }
  if (data.variante && !buscarVariante(leerVariantes(servicio.variantes), data.variante)) {
    return { error: `El servicio ya no tiene el modelo "${data.variante}"` }
  }

  if (data.tecnicoId) {
    const { data: tecnico, error: tecnicoError } = await supabaseAdmin
      .from("users")
      .select("id, rol, sucursal_id")
      .eq("id", data.tecnicoId)
      .eq("organization_id", organizationId)
      .eq("rol", "TECNICO")
      .is("deleted_at", null)
      .maybeSingle()
    if (tecnicoError) throw tecnicoError
    if (!tecnico) return { error: "Técnico inválido" }
    if (!tecnicoAsignable(tecnico, sucursalId, null)) return { error: "Ese técnico es de otra sucursal" }
  }

  const precioFijo = data.precioFijo ?? null
  return {
    columnas: {
      servicio_id: data.servicioId,
      variante: data.variante ?? null,
      tipo_dispositivo: data.tipoDispositivo,
      descripcion: data.descripcion,
      precio_fijo: precioFijo,
      precio_fijo_moneda: precioFijo === null ? null : (servicio.moneda ?? null),
      tecnico_id: data.tecnicoId ?? null,
      cada_meses: data.cadaMeses,
    },
  }
}

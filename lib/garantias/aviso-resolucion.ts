/**
 * El aviso al cliente cuando su reclamo de venta se resolvió en el acto (cambio
 * o reintegro, 445). No se envía solo: la decisión devuelve el texto y el link
 * de WhatsApp, y el taller lo manda. El re-ingreso ya tiene su aviso automático
 * (REINGRESO_GARANTIA) y su seguimiento público.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { formatCurrencyValue, type CurrencyCode } from "@/lib/currency"
import { generateWhatsAppUrl } from "@/lib/notifications/whatsapp-templates"
import { mensajeResolucionCliente } from "./resolucion"
import type { ResultadoDecisionReclamo } from "./reclamos"

export interface AvisoResolucionCliente {
  texto: string
  whatsappUrl: string | null
}

export async function avisoResolucionCliente(
  organizationId: string,
  d: ResultadoDecisionReclamo
): Promise<AvisoResolucionCliente | null> {
  const g = d.garantia
  if (!g || (!d.cambio && !d.reintegro)) return null
  // Ya se resolvió: si esto falla, la decisión vale igual y no hay aviso para copiar.
  try {
    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("nombre, nombre_mostrar, moneda, pais")
      .eq("id", organizationId)
      .maybeSingle()
    const base = {
      cliente: g.cliente_nombre,
      negocio: ((org?.nombre_mostrar || org?.nombre) as string | null) ?? "",
      producto: g.descripcion,
    }
    const texto = d.cambio
      ? mensajeResolucionCliente({
          ...base,
          tipo: "CAMBIO",
          numeroSerie: d.cambio.numeroSerieReemplazo,
          vence: g.dia_vencimiento.split("-").reverse().join("/"),
        })
      : mensajeResolucionCliente({
          ...base,
          tipo: "REINTEGRO",
          reembolso:
            d.reintegro!.montoReembolso > 0
              ? formatCurrencyValue(d.reintegro!.montoReembolso, (org?.moneda as CurrencyCode | null) ?? undefined)
              : null,
          metodo: d.reintegro!.metodoReembolso,
        })
    const telefono = g.cliente_telefono?.trim()
    return {
      texto,
      whatsappUrl: telefono ? generateWhatsAppUrl(telefono, texto, (org?.pais as string | null) ?? null) : null,
    }
  } catch (err) {
    console.error("Error armando el aviso de la resolución:", err)
    return null
  }
}

import { z } from "zod"
import { supabaseAdmin } from "@/lib/supabase"

/**
 * Alta del checklist de ingreso de una orden. La usan POST
 * /api/ordenes/[id]/checklist y POST /api/ordenes, que lo recibe dentro del
 * mismo pedido que crea la orden: una orden cargada sin conexión todavía no
 * tiene id, así que el checklist y la firma no pueden viajar en un segundo
 * pedido (se perdían).
 */
export const checklistRecepcionSchema = z.object({
  templateId: z.string().min(1, "Template requerido"),
  valores: z.record(z.string(), z.union([z.boolean(), z.string(), z.null()])),
  notas: z.string().optional(),
  firmaCliente: z.string().optional(),
  firmaMime: z.string().optional(),
})

export type ChecklistRecepcionInput = z.infer<typeof checklistRecepcionSchema>

export type ResultadoChecklistRecepcion =
  | { ok: true; checklist: Record<string, any> }
  | { ok: false; status: number; error: string }

/**
 * Quien llama ya validó que la orden existe, es de la organización y está en
 * el alcance del usuario.
 */
export async function guardarChecklistRecepcion(
  organizationId: string,
  ordenId: string,
  data: ChecklistRecepcionInput
): Promise<ResultadoChecklistRecepcion> {
  // Verificar que no exista ya un checklist
  const { data: existing } = await supabaseAdmin
    .from("checklist_recepcion")
    .select("id")
    .eq("orden_id", ordenId)
    .maybeSingle()

  if (existing) {
    return { ok: false, status: 400, error: "Esta orden ya tiene un checklist" }
  }

  // Verificar que el template existe y pertenece a la organización
  const { data: template, error: templateError } = await supabaseAdmin
    .from("checklist_templates")
    .select("id")
    .eq("id", data.templateId)
    .eq("organization_id", organizationId)
    .single()

  if (templateError || !template) {
    return { ok: false, status: 404, error: "Template no encontrado" }
  }

  const insertData: Record<string, any> = {
    orden_id: ordenId,
    template_id: data.templateId,
    valores: JSON.stringify(data.valores),
    notas: data.notas || null,
  }
  // Solo incluir firma si tiene datos
  if (data.firmaCliente) {
    insertData.firma_cliente = data.firmaCliente
    insertData.firma_mime = data.firmaMime || null
  }

  const { data: checklist, error: createError } = await supabaseAdmin
    .from("checklist_recepcion")
    .insert(insertData)
    .select()
    .single()

  if (createError || !checklist) {
    console.error("[CHECKLIST] Error al crear:", createError?.message, createError?.details, createError?.code)
    return {
      ok: false,
      status: 500,
      error: "Error al crear checklist: " + (createError?.message ?? "sin datos"),
    }
  }

  return { ok: true, checklist }
}

import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireSuperadmin } from "@/lib/superadmin-auth"
import { supabaseAdmin } from "@/lib/supabase"
import { createSuperadminAuditLogger } from "@/lib/superadmin-audit"
import { parsePagination, safeParseBody } from "@/lib/api-utils"
import { escapeOrIlikeTerm } from "@/lib/pg-search"

const updateLeadSchema = z.object({
  id: z.string().min(1, "ID requerido"),
  estado: z.enum(["NUEVO", "CONTACTADO", "CALIFICADO", "CONVERTIDO", "DESCARTADO"]).optional(),
  nombre: z.string().max(200).optional(),
  email: z.string().email().nullable().optional(),
  telefono: z.string().max(50).nullable().optional(),
  empresa: z.string().max(200).nullable().optional(),
  notas: z.string().max(5000).nullable().optional(),
  plan_interes: z.string().max(50).nullable().optional(),
  interes: z.string().max(500).nullable().optional(),
})

function filtrarLeads(query: any, searchParams: URLSearchParams): any {
  for (const campo of ["estado", "origen", "urgencia"]) {
    const valor = searchParams.get(campo)
    if (valor && valor !== "TODOS") query = query.eq(campo, valor)
  }

  const minScore = parseInt(searchParams.get("minScore") || "")
  if (minScore > 0) query = query.gte("score", minScore)

  const s = escapeOrIlikeTerm(searchParams.get("search") || "")
  if (s) {
    query = query.or(`nombre.ilike.%${s}%,email.ilike.%${s}%,telefono.ilike.%${s}%,empresa.ilike.%${s}%`)
  }
  return query
}

export async function GET(request: NextRequest) {
  const { error } = await requireSuperadmin()
  if (error) return error

  try {
    const { searchParams } = new URL(request.url)
    const sort = searchParams.get("sort") || "score_desc"
    const { limit, offset } = parsePagination(searchParams, { limit: 50 })

    let query = filtrarLeads(
      supabaseAdmin
        .from("leads")
        .select("*, chatbot_conversaciones(id, session_id, created_at, lead_capturado)", { count: "exact" }),
      searchParams
    )

    if (sort === "score_desc") {
      query = query.order("score", { ascending: false }).order("created_at", { ascending: false })
    } else if (sort === "score_asc") {
      query = query.order("score", { ascending: true }).order("created_at", { ascending: false })
    } else if (sort === "created_asc") {
      query = query.order("created_at", { ascending: true })
    } else {
      query = query.order("created_at", { ascending: false })
    }

    // Los totales se cuentan en la base, con los mismos filtros: la lista trae una página.
    const contar = () => filtrarLeads(supabaseAdmin.from("leads").select("id", { count: "exact", head: true }), searchParams)

    const [lista, calientes, calificados, convertidos] = await Promise.all([
      query.order("id", { ascending: true }).range(offset, offset + limit - 1),
      contar().gte("score", 80),
      contar().or("score.gte.70,estado.eq.CALIFICADO"),
      contar().eq("estado", "CONVERTIDO"),
    ])
    for (const res of [lista, calientes, calificados, convertidos]) if (res.error) throw res.error

    return NextResponse.json({
      leads: lista.data || [],
      total: lista.count || 0,
      stats: { calientes: calientes.count || 0, calificados: calificados.count || 0, convertidos: convertidos.count || 0 },
    })
  } catch (err) {
    console.error("Error fetching leads:", err)
    return NextResponse.json({ error: "Error al obtener leads" }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  const { error, email } = await requireSuperadmin()
  if (error) return error

  try {
    const parsed = await safeParseBody(request, updateLeadSchema)
    if ("error" in parsed) return parsed.error

    const { id, ...updates } = parsed.data

    const { data, error: dbError } = await supabaseAdmin
      .from("leads")
      .update({ ...updates, ultima_interaccion: new Date().toISOString() })
      .eq("id", id)
      .select()
      .single()

    if (dbError) throw dbError

    const auditLogger = createSuperadminAuditLogger(email, request)
    auditLogger.leadUpdate(id, updates).catch(() => {})

    return NextResponse.json(data)
  } catch (err) {
    console.error("Error updating lead:", err)
    return NextResponse.json({ error: "Error al actualizar lead" }, { status: 500 })
  }
}

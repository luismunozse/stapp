import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"

export interface AccesoRespaldo {
  org: { id: string; nombre: string; slug: string }
  userId: string
  email: string | null
}

/**
 * Quién puede descargar los datos del taller: un ADMIN en su propia sesión. No
 * se entrega a superadmin ni a sesiones impersonadas (la impersonación es de
 * solo lectura, pero esto es una fuga de datos). El taller sale SIEMPRE de la
 * sesión.
 */
export async function accesoAlRespaldo(): Promise<{ error: Response; acceso?: undefined } | { error?: undefined; acceso: AccesoRespaldo }> {
  const { error, userId, organizationId, session } = await requireAdmin()
  if (error) return { error }

  if (session!.user.isImpersonating || session!.user.isSuperadmin) {
    return { error: NextResponse.json({ error: "Acción no permitida en esta sesión" }, { status: 403 }) }
  }

  const { data: org, error: orgError } = await supabaseAdmin
    .from("organizations")
    .select("id, nombre, slug")
    .eq("id", organizationId!)
    .single()
  if (orgError || !org) return { error: NextResponse.json({ error: "Taller no encontrado" }, { status: 404 }) }

  return {
    acceso: {
      org: { id: org.id, nombre: org.nombre, slug: org.slug },
      userId: userId!,
      email: session!.user.email ?? null,
    },
  }
}

/** Auditoría (quién y cuándo, sin datos): best-effort, no bloquea la descarga. */
export async function auditarRespaldo({ org, userId, email }: AccesoRespaldo, extra: Record<string, unknown> = {}): Promise<void> {
  try {
    const { error } = await supabaseAdmin.from("audit_logs").insert({
      organization_id: org.id,
      user_id: userId,
      action: "EXPORT",
      entity: "organizations",
      entity_id: org.id,
      changes: { requested_by: email, ...extra },
    })
    if (error) console.error("[account/export] audit_logs:", error)
  } catch (err) {
    console.error("[account/export] audit_logs:", err)
  }
}

// El slug va dentro de un header: solo ASCII seguro (sin comillas, CRLF ni separadores de path).
function safeFilenamePart(slug: string): string {
  const clean = slug
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return clean || "taller"
}

/** Respuesta con el ZIP: `<prefijo>-<taller>[-<detalle>]-<fecha>.zip`. */
export function respuestaZip(zip: ReadableStream<Uint8Array>, prefijo: string, slug: string, detalle = ""): Response {
  const fecha = new Date().toISOString().slice(0, 10)
  const nombre = [prefijo, safeFilenamePart(String(slug)), detalle, fecha].filter(Boolean).join("-")
  return new Response(zip, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${nombre}.zip"`,
      "Cache-Control": "no-store",
    },
  })
}

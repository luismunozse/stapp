import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { createHash } from "crypto"
import { z } from "zod"

const abandonoSchema = z.object({
  cliente: z.object({
    nombre: z.string().min(1).max(120),
    telefono: z.string().min(4).max(40),
    email: z.string().email().optional().or(z.literal("")),
  }),
  items: z.array(z.object({
    itemId: z.string(),
    varianteId: z.string().nullable().optional(),
    varianteEtiqueta: z.string().nullable().optional(),
    nombre: z.string().max(200),
    cantidad: z.number().int().positive(),
    precioUnitario: z.number().min(0),
    imagen_url: z.string().url().nullable().optional(),
  })).min(1).max(50),
  total: z.number().min(0),
  cuponCodigo: z.string().max(32).optional(),
  // Consent explícito requerido para snapshot PII (Ley 25.326 / GDPR-like).
  consent: z.literal(true),
})

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params

  if (!slug || !/^[a-z0-9]([a-z0-9-]{1,48}[a-z0-9])?$/.test(slug)) {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  const parsed = abandonoSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  const { data: config } = await supabaseAdmin
    .from("catalogo_config")
    .select("organization_id, activo")
    .eq("slug", slug)
    .maybeSingle()

  if (!config || !config.activo) {
    return NextResponse.json({ ok: true })
  }

  const d = parsed.data
  const telefono = d.cliente.telefono.trim()

  const ua = req.headers.get("user-agent") || ""
  const fwd = req.headers.get("x-forwarded-for") || ""
  const ip = fwd.split(",")[0]?.trim() || req.headers.get("x-real-ip") || ""
  const visitorHash = ip
    ? createHash("sha256").update(`${ip}|${ua}|${slug}`).digest("hex").slice(0, 32)
    : null

  // El carrito a actualizar se busca por el visitante (visitor_hash), NUNCA por
  // el teléfono que viene en el body: con el teléfono como clave, cualquiera
  // que supiera el número de un cliente le pisaba el carrito (nombre, email,
  // ítems) y el taller le escribía a esa persona por productos que no eligió.
  // Sin visitor_hash no hay nada propio que actualizar: se inserta.
  const { data: existing } = visitorHash
    ? await supabaseAdmin
        .from("catalogo_carritos_abandonados")
        .select("id")
        .eq("organization_id", config.organization_id)
        .eq("visitor_hash", visitorHash)
        .is("recovered_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null }

  const payload = {
    organization_id: config.organization_id,
    catalogo_slug: slug,
    visitor_hash: visitorHash,
    cliente_nombre: d.cliente.nombre.trim(),
    cliente_telefono: telefono,
    cliente_email: d.cliente.email?.trim() || null,
    items: d.items,
    total_estimado: d.total,
    cupon_codigo: d.cuponCodigo?.toUpperCase() || null,
    consent_at: new Date().toISOString(),
  }

  // Si el teléfono ya tiene un carrito abierto de OTRO visitante, el índice
  // único parcial (organization_id, cliente_telefono) rechaza la escritura
  // (23505) y ese carrito queda como estaba. La respuesta es la misma: no se
  // revela que el número ya está cargado.
  const { error: writeError } = existing
    ? await supabaseAdmin
        .from("catalogo_carritos_abandonados")
        .update(payload)
        .eq("id", existing.id)
    : await supabaseAdmin
        .from("catalogo_carritos_abandonados")
        .insert(payload)
  if (writeError && writeError.code !== "23505") {
    console.error("[catalogo/abandono] No se pudo guardar el carrito:", writeError.message)
  }

  return NextResponse.json({ ok: true })
}

import { NextResponse } from "next/server"
import { createHmac, timingSafeEqual } from "crypto"
import { supabaseAdmin } from "@/lib/supabase"
import { transicionarOrden } from "@/lib/orden-transicion"
import { esAfirmacionCorta, patronCandidatosTelefono, ultimos10Digitos } from "@/lib/whatsapp/respuesta-presupuesto"

// GET: Verificación del webhook por Meta
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const mode = searchParams.get("hub.mode")
  const token = searchParams.get("hub.verify_token")
  const challenge = searchParams.get("hub.challenge")

  if (mode !== "subscribe" || !token || !challenge) {
    return NextResponse.json({ error: "Missing params" }, { status: 400 })
  }

  // Buscar organización con este verify token
  const { data } = await supabaseAdmin
    .from("whatsapp_config")
    .select("id")
    .eq("webhook_verify_token", token)
    .single()

  if (!data) {
    return NextResponse.json({ error: "Invalid token" }, { status: 403 })
  }

  // Responder con el challenge para verificar
  return new NextResponse(challenge, {
    status: 200,
    headers: { "Content-Type": "text/plain" },
  })
}

/**
 * Verify Meta's X-Hub-Signature-256 HMAC signature.
 * Returns true only when the signature matches.
 * Exported for unit-testing.
 */
export function verifyMetaSignature(rawBody: string, signatureHeader: string, appSecret: string): boolean {
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex")
  const received = signatureHeader.startsWith("sha256=") ? signatureHeader.slice(7) : signatureHeader

  // Guard equal length before timingSafeEqual (it throws on length mismatch)
  if (expected.length !== received.length) return false

  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(received, "hex"))
}

// POST: Recibir eventos de WhatsApp (status updates, mensajes entrantes)
export async function POST(request: Request) {
  // ── Fix 1: HMAC signature verification ──────────────────────────────────
  const appSecret = process.env.WHATSAPP_APP_SECRET
  if (!appSecret) {
    console.error("[whatsapp/webhook] WHATSAPP_APP_SECRET is not configured — refusing to process")
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 })
  }

  const signatureHeader = request.headers.get("x-hub-signature-256")
  if (!signatureHeader) {
    return NextResponse.json({ error: "Missing signature" }, { status: 401 })
  }

  // Read raw body ONCE — needed for both HMAC verification and JSON parsing
  const rawBody = await request.text()

  if (!verifyMetaSignature(rawBody, signatureHeader, appSecret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
  }
  // ────────────────────────────────────────────────────────────────────────

  try {
    const body = JSON.parse(rawBody)

    // Procesar cada entry
    const entries = body.entry || []
    for (const entry of entries) {
      const changes = entry.changes || []
      for (const change of changes) {
        const value = change.value

        // Status updates
        if (value.statuses) {
          for (const status of value.statuses) {
            await supabaseAdmin
              .from("whatsapp_messages")
              .update({
                status: status.status, // sent, delivered, read, failed
                error_code: status.errors?.[0]?.code,
                error_message: status.errors?.[0]?.message,
              })
              .eq("whatsapp_message_id", status.id)
          }
        }

        // Mensajes entrantes
        if (value.messages) {
          for (const message of value.messages) {
            if (message.type === "text") {
              await processIncomingMessage(
                value.metadata?.phone_number_id,
                message.from,
                message.text?.body || ""
              )
            }
          }
        }
      }
    }

    return NextResponse.json({ status: "ok" })
  } catch (err) {
    console.error("Error processing WA webhook:", err)
    return NextResponse.json({ status: "ok" }) // Siempre 200 para Meta
  }
}

/**
 * Procesar mensaje entrante del cliente.
 * Si responde afirmativamente a un presupuesto pendiente, auto-aprobar.
 */
async function processIncomingMessage(
  phoneNumberId: string,
  from: string,
  text: string
) {
  // Solo una afirmación corta que sea el mensaje ENTERO aprueba el presupuesto
  // (regex anclada, lib/whatsapp/respuesta-presupuesto.ts). Una pregunta que
  // contiene "si" ("y si no lo arreglo cuánto sale?") no es un sí.
  if (!esAfirmacionCorta(text)) {
    return // Not an affirmative response
  }

  // Buscar la organización por phone_number_id
  const { data: config } = await supabaseAdmin
    .from("whatsapp_config")
    .select("organization_id")
    .eq("phone_number_id", phoneNumberId)
    .single()

  if (!config) return

  // Match de teléfono por los últimos 10 dígitos de los dos lados. Meta manda
  // los móviles argentinos como 549 + 10 dígitos: sacarle solo el "54" dejaba
  // un 9 adelante y el cliente nunca aparecía.
  const telefonoRemitente = ultimos10Digitos(from)
  if (telefonoRemitente.length < 10) return

  // Prefiltro en la base (tolera espacios y guiones) y match exacto acá.
  const { data: candidatos } = await supabaseAdmin
    .from("clientes")
    .select("id, telefono")
    .eq("organization_id", config.organization_id)
    .ilike("telefono", patronCandidatosTelefono(telefonoRemitente))
    .limit(200)

  const clientes = (candidatos ?? []).filter(
    (c: { id: string; telefono: string | null }) => ultimos10Digitos(c.telefono) === telefonoRemitente
  )

  if (clientes.length === 0) return

  // Buscar orden PRESUPUESTADA de este cliente
  const { data: orden } = await supabaseAdmin
    .from("ordenes_servicio")
    .select("id, numero_orden")
    .eq("organization_id", config.organization_id)
    .in("cliente_id", clientes.map((c: { id: string }) => c.id))
    .eq("estado", "PRESUPUESTADO")
    .order("fecha_ingreso", { ascending: false })
    .limit(1)
    .single()

  if (!orden) return

  // Auto-aprobar: transición atómica PRESUPUESTADO -> APROBADO. Si la orden ya
  // no está en ese estado (race), no-op silencioso — el bot no tiene una UX de
  // error que mostrar, así que no emitimos evento.
  const resultado = await transicionarOrden(supabaseAdmin, {
    ordenId: orden.id,
    organizationId: config.organization_id,
    esperado: "PRESUPUESTADO",
    nuevo: "APROBADO",
    camposExtra: {
      presupuesto_aprobado_portal: true,
      presupuesto_fecha_aprobacion: new Date().toISOString(),
    },
  })

  if (!resultado.ok) return

  // Registrar evento
  await supabaseAdmin.from("orden_eventos").insert({
    orden_id: orden.id,
    organization_id: config.organization_id,
    tipo: "PRESUPUESTO_APROBADO",
    estado_anterior: "PRESUPUESTADO",
    estado_nuevo: "APROBADO",
    descripcion: "Presupuesto aprobado por el cliente via WhatsApp",
    metadata: { aprobadoDesdeWhatsApp: true, from },
  })
}

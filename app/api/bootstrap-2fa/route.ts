import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import {
  generateTOTPSecret,
  encryptSecret,
  generateBackupCodes,
  hashBackupCodes,
} from "@/lib/totp"
import QRCode from "qrcode"
import { createHash, timingSafeEqual } from "crypto"
import { logSuperadminAudit, extractRequestInfo } from "@/lib/superadmin-audit"

// Comparación en tiempo constante (sobre SHA-256, así el largo tampoco se filtra).
function tokenCoincide(recibido: string, esperado: string): boolean {
  const a = createHash("sha256").update(recibido, "utf8").digest()
  const b = createHash("sha256").update(esperado, "utf8").digest()
  return timingSafeEqual(a, b)
}

// One-shot endpoint to enable 2FA for a superadmin account without being able
// to log in (chicken-and-egg: SUPERADMIN_REQUIRES_2FA_SETUP blocks login).
// Runs on Vercel so encryption uses the production NEXTAUTH_SECRET.
//
// Usage: POST /api/bootstrap-2fa with body { email, token } where token matches
// env ADMIN_2FA_BOOTSTRAP_TOKEN (set this in Vercel just for this operation and
// remove right after). The endpoint 404s if the env var isn't set, so there's
// nothing to attack when not in use.
//
// It only ENROLLS: an account that already has 2FA on is refused, so a leaked
// or forgotten token cannot be used to replace a superadmin's second factor.
// Every use (and every refusal after a valid token) lands in the audit log.
export async function POST(request: Request) {
  const bootstrapToken = process.env.ADMIN_2FA_BOOTSTRAP_TOKEN
  if (!bootstrapToken) {
    return NextResponse.json({ error: "Not found" }, { status: 404 })
  }

  let body: { email?: string; token?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const { email, token } = body
  if (typeof email !== "string" || typeof token !== "string" || !email || !token) {
    return NextResponse.json(
      { error: "email and token are required" },
      { status: 400 }
    )
  }

  if (!tokenCoincide(token, bootstrapToken)) {
    return NextResponse.json({ error: "Invalid token" }, { status: 401 })
  }

  const superadminEmails =
    process.env.SUPERADMIN_EMAILS?.split(",").map((e) => e.trim().toLowerCase()) || []
  if (!superadminEmails.includes(email.toLowerCase())) {
    return NextResponse.json(
      { error: "Email is not in SUPERADMIN_EMAILS" },
      { status: 403 }
    )
  }

  const { data: user, error: userErr } = await supabaseAdmin
    .from("users")
    .select("id, email, totp_enabled")
    .eq("email", email.trim().toLowerCase())
    .single()

  if (userErr || !user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 })
  }

  const { ipAddress, userAgent } = extractRequestInfo(request)
  const auditar = (description: string, resultado: "rechazado" | "activado") =>
    logSuperadminAudit({
      userId: user.id,
      email: user.email,
      action: "UPDATE",
      entity: "users",
      entityId: user.id,
      description,
      metadata: { origen: "bootstrap-2fa", resultado },
      ipAddress,
      userAgent,
    })

  // Ya tiene 2FA: este endpoint no lo reemplaza. Para rotarlo hay que entrar
  // al panel con el segundo factor actual (o un código de respaldo).
  if (user.totp_enabled) {
    await auditar("Bootstrap de 2FA rechazado: la cuenta ya tiene 2FA activado", "rechazado")
    return NextResponse.json(
      { error: "2FA is already enabled for this account" },
      { status: 409 }
    )
  }

  const { secret, uri } = generateTOTPSecret(user.email)
  const encrypted = encryptSecret(secret)
  const backupCodes = generateBackupCodes()
  const hashed = await hashBackupCodes(backupCodes)

  const { error: updateErr } = await supabaseAdmin
    .from("users")
    .update({
      totp_enabled: true,
      totp_secret: encrypted,
      totp_backup_codes: hashed,
    })
    .eq("id", user.id)

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 })
  }

  await auditar("2FA de superadmin activado por el endpoint de bootstrap", "activado")

  const qrDataUrl = await QRCode.toDataURL(uri)

  return NextResponse.json({
    ok: true,
    email: user.email,
    secret,
    uri,
    qrDataUrl,
    backupCodes,
    note: "Escaneá el QR con una app TOTP y guardá los backup codes. Desactivá ADMIN_2FA_BOOTSTRAP_TOKEN en Vercel ahora.",
  })
}

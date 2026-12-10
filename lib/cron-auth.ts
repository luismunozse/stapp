import { NextResponse } from "next/server"
import { createHash, timingSafeEqual } from "crypto"

/** Comparación en tiempo constante (sobre SHA-256, así el largo tampoco se filtra). */
function igualesEnTiempoConstante(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest()
  const hb = createHash("sha256").update(b, "utf8").digest()
  return timingSafeEqual(ha, hb)
}

/**
 * Valida que un request a un endpoint /api/cron/* venga del scheduler
 * autorizado (Vercel cron o superadmin run-cron) usando CRON_SECRET.
 *
 * Falla cerrada: si CRON_SECRET no está definida, devuelve 500.
 * El patrón previo `if (expectedKey && header !== ...)` dejaba el endpoint
 * abierto cuando la env var faltaba en runtime.
 */
export function requireCronAuth(request: Request): NextResponse | null {
  const expectedKey = process.env.CRON_SECRET
  if (!expectedKey) {
    return NextResponse.json(
      { error: "CRON_SECRET no configurado en el servidor" },
      { status: 500 }
    )
  }
  const authHeader = request.headers.get("authorization")
  if (!authHeader || !igualesEnTiempoConstante(authHeader, `Bearer ${expectedKey}`)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 })
  }
  return null
}

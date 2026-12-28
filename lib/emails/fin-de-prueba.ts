/**
 * Correos del final de la prueba. Al terminar, la cuenta pasa sola al plan Free: nadie se queda sin
 * entrar. Lo que se pierde y lo que sigue sale de `lib/plan-copy`, igual que la página de precios.
 */

import { FALLBACK_ALL_PLANS, featuresGained, freeLimitsSummary } from "@/lib/plan-copy"

const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"

const { free, profesional } = FALLBACK_ALL_PLANS

/** Lo que el Free no tiene. Las primeras de la lista de precios; el resto se ve en la página de planes. */
const SOLO_EN_PROFESIONAL = [...featuresGained(profesional, free).slice(0, 4), "Órdenes, clientes y usuarios sin límite"]

/** Una frase con lo que sigue funcionando en el plan Free. */
export const SIGUE_EN_FREE = `órdenes, caja, inventario y ventas de mostrador (POS), con ${freeLimitsSummary(free.limits)}`

export function buildTrialDay25Email(
  nombre: string,
  org: string,
  billingUrl: string,
): { subject: string; html: string } {
  const subject = `Te quedan 5 días de prueba en STApp`
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#f3f4f6;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;"><tr><td align="center" style="padding:40px 20px;">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
<tr><td style="background:linear-gradient(135deg,#3b82f6,#1d4ed8);padding:32px 40px;text-align:center;border-radius:16px 16px 0 0;">
<table cellpadding="0" cellspacing="0" style="margin:0 auto;"><tr>
<td style="vertical-align:middle;padding-right:10px;"><img src="https://${ROOT_DOMAIN}/icon-192.png" style="height:36px;width:36px;border-radius:8px;" alt="" /></td>
<td style="vertical-align:middle;"><span style="color:#fff;font-size:24px;font-weight:700;">STApp</span></td>
</tr></table></td></tr>
<tr><td style="background:#fff;padding:40px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 16px 16px;">
<h1 style="color:#1f2937;font-size:24px;font-weight:700;text-align:center;margin:0 0 16px;">Te quedan 5 días de prueba</h1>
<p style="color:#4b5563;font-size:16px;text-align:center;margin:0 0 24px;">Hola <strong>${nombre}</strong>, en 5 días termina la prueba de <strong>${org}</strong> y tu cuenta pasa sola al plan Free. Seguís entrando como siempre, con todos tus datos.</p>
<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr>
<td style="background:#eff6ff;padding:20px;border-radius:12px;border:1px solid #bfdbfe;">
<p style="color:#1e40af;font-size:15px;margin:0 0 12px;font-weight:600;">Solo en el plan Profesional:</p>
<table width="100%" cellpadding="0" cellspacing="0">
${SOLO_EN_PROFESIONAL.map((f) => `<tr><td style="color:#1e3a8a;font-size:14px;padding:3px 0;">• ${f}</td></tr>`).join("\n")}
</table></td></tr></table>
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:8px 0 16px;">
<a href="${billingUrl}" style="background:#3b82f6;color:#fff;padding:16px 32px;text-decoration:none;border-radius:10px;font-weight:600;font-size:16px;display:inline-block;">Seguir con el Profesional</a>
</td></tr></table>
<p style="color:#9ca3af;font-size:13px;text-align:center;margin:16px 0 0;">En el plan Free te queda: ${SIGUE_EN_FREE}. Podés pasar al Profesional cuando quieras.</p>
</td></tr>
<tr><td style="padding:24px 40px;text-align:center;"><p style="color:#9ca3af;font-size:13px;margin:0;">Este correo fue enviado automáticamente por STApp.</p></td></tr>
</table></td></tr></table></body></html>`
  return { subject, html }
}

export function buildTrialDay28Email(
  nombre: string,
  org: string,
  billingUrl: string,
): { subject: string; html: string } {
  const subject = `En 2 días tu cuenta de STApp pasa al plan Free`
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#f3f4f6;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;"><tr><td align="center" style="padding:40px 20px;">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
<tr><td style="background:linear-gradient(135deg,#f97316,#dc2626);padding:32px 40px;text-align:center;border-radius:16px 16px 0 0;">
<table cellpadding="0" cellspacing="0" style="margin:0 auto;"><tr>
<td style="vertical-align:middle;padding-right:10px;"><img src="https://${ROOT_DOMAIN}/icon-192.png" style="height:36px;width:36px;border-radius:8px;" alt="" /></td>
<td style="vertical-align:middle;"><span style="color:#fff;font-size:24px;font-weight:700;">STApp</span></td>
</tr></table></td></tr>
<tr><td style="background:#fff;padding:40px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 16px 16px;">
<h1 style="color:#1f2937;font-size:24px;font-weight:700;text-align:center;margin:0 0 16px;">Quedan 2 días de prueba</h1>
<p style="color:#4b5563;font-size:16px;text-align:center;margin:0 0 20px;">Hola <strong>${nombre}</strong>, la prueba de <strong>${org}</strong> termina en 2 días. Tu cuenta pasa sola al plan Free, con todos tus datos. Para seguir con esto necesitás el Profesional:</p>
<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr>
<td style="background:#fef2f2;padding:20px;border-radius:12px;border:1px solid #fecaca;">
<table width="100%" cellpadding="0" cellspacing="0">
${SOLO_EN_PROFESIONAL.map((f) => `<tr><td style="color:#991b1b;font-size:15px;padding:4px 0;font-weight:600;">• ${f}</td></tr>`).join("\n")}
</table></td></tr></table>
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:8px 0 16px;">
<a href="${billingUrl}" style="background:#dc2626;color:#fff;padding:16px 32px;text-decoration:none;border-radius:10px;font-weight:700;font-size:16px;display:inline-block;">Seguir con el Profesional</a>
</td></tr></table>
<p style="color:#6b7280;font-size:14px;text-align:center;margin:16px 0 0;">En el plan Free te queda: ${SIGUE_EN_FREE}.</p>
<p style="color:#6b7280;font-size:14px;text-align:center;margin:8px 0 0;">El Profesional no tiene permanencia: cancelás cuando quieras.</p>
</td></tr>
<tr><td style="padding:24px 40px;text-align:center;"><p style="color:#9ca3af;font-size:13px;margin:0;">Este correo fue enviado automáticamente por STApp.</p></td></tr>
</table></td></tr></table></body></html>`
  return { subject, html }
}

export function getReactivationEmailHtml(nombre: string, org: string, reactivarUrl: string): string {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#f3f4f6;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;"><tr><td align="center" style="padding:40px 20px;">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
<tr><td style="background:linear-gradient(135deg,#f59e0b,#d97706);padding:32px 40px;text-align:center;border-radius:16px 16px 0 0;">
<table cellpadding="0" cellspacing="0" style="margin:0 auto;"><tr>
<td style="vertical-align:middle;padding-right:10px;"><img src="https://${ROOT_DOMAIN}/icon-192.png" style="height:36px;width:36px;border-radius:8px;" /></td>
<td style="vertical-align:middle;"><span style="color:#fff;font-size:24px;font-weight:700;">STApp</span></td>
</tr></table></td></tr>
<tr><td style="background:#fff;padding:40px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 16px 16px;">
<h1 style="color:#1f2937;font-size:24px;font-weight:700;text-align:center;margin:0 0 16px;">Tenés 7 días más para probar STApp</h1>
<p style="color:#4b5563;font-size:16px;text-align:center;margin:0 0 24px;">Hola <strong>${nombre}</strong>, la prueba de <strong>${org}</strong> terminó y tu cuenta sigue en el plan Free, con todos tus datos. Si te faltó tiempo, podés probar el Profesional 7 días más, gratis.</p>
<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr>
<td style="background:#fffbeb;padding:24px;border-radius:12px;border:1px solid #fde68a;text-align:center;">
<p style="color:#92400e;font-size:16px;margin:0;font-weight:600;">Los 7 días empiezan cuando tocás el botón.</p>
</td></tr></table>
<p style="color:#4b5563;font-size:15px;text-align:center;margin:0 0 8px;">Aprovechá para:</p>
<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
<tr><td style="color:#4b5563;font-size:15px;padding:4px 0;">• Cargar tus clientes y órdenes reales</td></tr>
<tr><td style="color:#4b5563;font-size:15px;padding:4px 0;">• Probar las notificaciones por WhatsApp</td></tr>
<tr><td style="color:#4b5563;font-size:15px;padding:4px 0;">• Ver cómo funciona el seguimiento público</td></tr>
<tr><td style="color:#4b5563;font-size:15px;padding:4px 0;">• Mandar presupuestos que tu cliente aprueba online</td></tr>
</table>
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px 0;">
<a href="${reactivarUrl}" style="background:#f59e0b;color:#fff;padding:16px 32px;text-decoration:none;border-radius:10px;font-weight:600;font-size:16px;display:inline-block;">Probar 7 días más</a>
</td></tr></table>
<p style="color:#9ca3af;font-size:13px;text-align:center;margin:24px 0 0;">Se puede usar una sola vez. Después volvés al plan Free, sin perder nada de lo que cargaste.</p>
</td></tr>
<tr><td style="padding:24px 40px;text-align:center;"><p style="color:#9ca3af;font-size:13px;margin:0;">Este correo fue enviado automáticamente por STApp.</p></td></tr>
</table></td></tr></table></body></html>`
}

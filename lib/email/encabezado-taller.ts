import { escapeHtml } from "@/lib/escape-html"

/** La dirección del logo lista para el HTML, o null si un correo no la puede mostrar. */
export function logoParaCorreo(logoUrl?: string | null): string | null {
  const url = logoUrl?.trim() ?? ""
  return /^https?:\/\//i.test(url) ? escapeHtml(url) : null
}

/**
 * El logo sobre blanco: muchos son oscuros o transparentes y se perdían en el azul.
 * `height` es para Outlook, que ignora max-height. `logo` ya viene de logoParaCorreo.
 */
export function imagenLogoTaller(logo: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin: 0 auto 12px auto;">
                      <tr>
                        <td style="background-color: #ffffff; padding: 8px; border-radius: 12px; line-height: 0;">
                          <img src="${logo}" alt="" height="56" style="display: block; height: auto; width: auto; max-height: 56px; max-width: 180px;" />
                        </td>
                      </tr>
                    </table>`
}

/**
 * Encabezado de los avisos que el taller le manda a su cliente. Sin logo no
 * agrega nada: el correo queda como el texto simple de siempre.
 */
export function encabezadoTaller(nombre: string, logoUrl?: string | null): string {
  const logo = logoParaCorreo(logoUrl)
  if (!logo) return ""
  return `
    <div style="background: #1d4ed8; background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%); padding: 24px; margin: 0 0 24px 0; border-radius: 12px; text-align: center;">
      ${imagenLogoTaller(logo)}
      <span style="color: #ffffff; font-size: 22px; font-weight: 700;">${escapeHtml(nombre)}</span>
    </div>`
}

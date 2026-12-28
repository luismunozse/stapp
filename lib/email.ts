import { formatCurrencyValue, type CurrencyCode, DEFAULT_CURRENCY } from "@/lib/currency"
import { formatDateValue } from "@/lib/timezone"
import { CONTACT_EMAIL } from "@/lib/contact"
import { escapeHtml } from "@/lib/escape-html"

// ============================================
// ESTILOS BASE
// ============================================
const getEmailStyles = () => `
  <style>
    @media (prefers-color-scheme: dark) {
      .email-body { background-color: #1a1a1a !important; }
      .email-container { background-color: #1a1a1a !important; }
      .email-content { background-color: #262626 !important; border-color: #404040 !important; }
      .email-card { background-color: #333333 !important; border-color: #404040 !important; }
      .text-heading { color: #f5f5f5 !important; }
      .text-body { color: #e5e5e5 !important; }
      .text-muted { color: #a3a3a3 !important; }
      .text-link { color: #60a5fa !important; }
      .divider { border-color: #404040 !important; }
      .footer-section { background-color: #1f1f1f !important; border-color: #404040 !important; }
    }
  </style>
`

const getBaseTemplate = (options: {
  preheader: string
  headerGradient?: string
  content: string
  footerText?: string
  /** Correo que firma el taller: su nombre va en el encabezado en vez de STApp. Ya escapado. */
  nombreEncabezado?: string
  /** Logo del taller, arriba de su nombre. Ya escapado. */
  logoEncabezado?: string | null
  rootDomain: string
}) => {
  const {
    preheader,
    headerGradient = "linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%)",
    content,
    footerText = "Este correo fue enviado automáticamente. Por favor no respondas a este mensaje.",
    nombreEncabezado,
    logoEncabezado,
    rootDomain,
  } = options

  // El logo va sobre blanco: muchos son oscuros o transparentes y se perdían en el azul.
  // `height` es para Outlook, que ignora max-height.
  // Arriba del nombre y no al lado: en un celular, uno apaisado no le dejaba lugar.
  const logoTaller = nombreEncabezado && logoEncabezado
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin: 0 auto 12px auto;">
                      <tr>
                        <td style="background-color: #ffffff; padding: 8px; border-radius: 12px; line-height: 0;">
                          <img src="${logoEncabezado}" alt="" height="56" style="display: block; height: auto; width: auto; max-height: 56px; max-width: 180px;" />
                        </td>
                      </tr>
                    </table>`
    : ""

  return `
    <!DOCTYPE html>
    <html lang="es">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta name="color-scheme" content="light dark">
        <meta name="supported-color-schemes" content="light dark">
        <title>${nombreEncabezado || "STApp"}</title>
        ${getEmailStyles()}
      </head>
      <body class="email-body" style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; background-color: #f3f4f6;">

        <!-- Preheader (texto de preview en inbox) -->
        <div style="display: none; max-height: 0; overflow: hidden; mso-hide: all;">
          ${preheader}
          ${"&nbsp;".repeat(100)}
        </div>

        <!-- Contenedor principal -->
        <table class="email-container" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color: #f3f4f6;">
          <tr>
            <td align="center" style="padding: 40px 20px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px;">

                <!-- Header con logo -->
                <tr>
                  <td style="background: ${headerGradient}; padding: 32px 40px; text-align: center; border-radius: 16px 16px 0 0;">
                    ${logoTaller}
                    <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 0 auto;">
                      <tr>
                        ${nombreEncabezado ? "" : `<td style="vertical-align: middle; padding-right: 10px;">
                          <img src="https://${rootDomain}/icon-192.png" alt="" style="height: 36px; width: 36px; border-radius: 8px;" />
                        </td>`}
                        <td style="vertical-align: middle;">
                          <span style="color: #ffffff; font-size: 24px; font-weight: 700; letter-spacing: -0.5px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">${nombreEncabezado || "STApp"}</span>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <!-- Contenido -->
                <tr>
                  <td class="email-content" style="background-color: #ffffff; padding: 40px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 16px 16px;">
                    ${content}
                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td class="footer-section" style="padding: 24px 40px; text-align: center;">
                    <p class="text-muted" style="color: #9ca3af; font-size: 13px; margin: 0 0 12px 0;">
                      ${footerText}
                    </p>
                    <p class="text-muted" style="color: #9ca3af; font-size: 12px; margin: 0;">
                      <a href="https://${rootDomain}" class="text-link" style="color: #3b82f6; text-decoration: none;">STApp</a>
                      &nbsp;•&nbsp;
                      <a href="https://${rootDomain}/ayuda" class="text-link" style="color: #3b82f6; text-decoration: none;">Centro de ayuda</a>
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>

      </body>
    </html>
  `
}

// ============================================
// COMPONENTES REUTILIZABLES
// ============================================
const getButton = (href: string, text: string, color = "#3b82f6") => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" style="padding: 32px 0;">
        <a href="${href}"
           style="background: ${color}; color: #ffffff; padding: 16px 32px; text-decoration: none; border-radius: 10px; font-weight: 600; font-size: 16px; display: inline-block; box-shadow: 0 4px 14px 0 rgba(59, 130, 246, 0.3);">
          ${text}
        </a>
      </td>
    </tr>
  </table>
`

const getInfoCard = (content: string, bgColor = "#f9fafb") => `
  <table class="email-card" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin: 24px 0;">
    <tr>
      <td style="background-color: ${bgColor}; padding: 24px; border-radius: 12px; border: 1px solid #e5e7eb;">
        ${content}
      </td>
    </tr>
  </table>
`

const getDivider = () => `
  <hr class="divider" style="border: none; border-top: 1px solid #e5e7eb; margin: 32px 0;">
`

// ============================================
// ENVÍO DE EMAIL
// ============================================
import { sendPlatform, sendCustomer, type EmailMessage } from "@/lib/email/index"

type SendEmailParams = EmailMessage

/**
 * Envio de correo de PLATAFORMA. Para correo dirigido al cliente final del
 * taller usar `sendCustomer` de "@/lib/email/index": sale por otro proveedor y
 * otro dominio a proposito.
 */
export async function sendEmail(params: SendEmailParams) {
  return sendPlatform(params)
}

interface SendVerificationEmailParams {
  email: string
  token: string
  nombre: string
  slug: string
}

export async function sendVerificationEmail({
  email,
  token,
  nombre,
  slug,
}: SendVerificationEmailParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const verifyUrl = `https://${slug}.${rootDomain}/verificar-email?token=${token}`
  const nombreSeguro = escapeHtml(nombre)

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding-bottom: 24px;">
          <img src="https://${rootDomain}/icon-192.png" alt="STApp" style="width: 80px; height: 80px;" />
        </td>
      </tr>
      <tr>
        <td align="center">
          <h1 class="text-heading" style="color: #1f2937; font-size: 24px; font-weight: 700; margin: 0 0 8px 0;">
            ¡Bienvenido a STApp!
          </h1>
        </td>
      </tr>
    </table>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 16px 0 0 0;">
      Hola <strong>${nombreSeguro}</strong>, gracias por registrarte.
    </p>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 8px 0 0 0;">
      Para completar tu registro y acceder a tu cuenta, verificá tu correo electrónico.
    </p>

    ${getButton(verifyUrl, "Verificar mi cuenta")}

    ${getInfoCard(`
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td align="center">
            <p class="text-muted" style="color: #6b7280; font-size: 14px; margin: 0;">
              ⏱️ Este enlace expirará en <strong>24 horas</strong>
            </p>
          </td>
        </tr>
      </table>
    `)}

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; text-align: center; margin: 0 0 8px 0;">
      ¿El botón no funciona? Copiá y pegá este enlace en tu navegador:
    </p>
    <p class="text-link" style="color: #3b82f6; font-size: 12px; word-break: break-all; text-align: center; margin: 0;">
      ${verifyUrl}
    </p>

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 12px; text-align: center; margin: 0;">
      Si no creaste esta cuenta, podés ignorar este correo de forma segura.
    </p>
  `

  return sendEmail({
    to: email,
    subject: "Verificá tu cuenta - STApp",
    html: getBaseTemplate({
      preheader: `${nombreSeguro}, verificá tu email para activar tu cuenta de STApp`,
      content,
      rootDomain,
      footerText: "Este correo fue enviado porque alguien se registró con esta dirección de email.",
    }),
  })
}

interface SendAccountActivatedEmailParams {
  email: string
  nombre: string
  slug: string
}

/**
 * Confirmación post-verificación: se envía justo después de que el usuario
 * verifica su email. Confirma que la cuenta quedó activa e incluye el enlace
 * directo de ingreso a su subdominio.
 */
export async function sendAccountActivatedEmail({
  email,
  nombre,
  slug,
}: SendAccountActivatedEmailParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const loginUrl = `https://${slug}.${rootDomain}/login`
  const nombreSeguro = escapeHtml(nombre)

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding-bottom: 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="background: linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%); width: 80px; height: 80px; border-radius: 50%; text-align: center; vertical-align: middle; font-size: 36px;">
                &#9989;
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td align="center">
          <h1 class="text-heading" style="color: #1f2937; font-size: 24px; font-weight: 700; margin: 0 0 8px 0;">
            ¡Tu cuenta está activa!
          </h1>
        </td>
      </tr>
    </table>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 16px 0 0 0;">
      Hola <strong>${nombreSeguro}</strong>, tu correo fue verificado correctamente.
    </p>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 8px 0 0 0;">
      Ya podés ingresar a tu cuenta y empezar a usar STApp.
    </p>

    ${getButton(loginUrl, "Iniciar sesión", "#22c55e")}

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; text-align: center; margin: 0 0 8px 0;">
      ¿El botón no funciona? Copiá y pegá este enlace en tu navegador:
    </p>
    <p class="text-link" style="color: #3b82f6; font-size: 12px; word-break: break-all; text-align: center; margin: 0;">
      ${loginUrl}
    </p>
  `

  return sendEmail({
    to: email,
    subject: "Tu cuenta está activa - STApp",
    html: getBaseTemplate({
      preheader: `${nombreSeguro}, tu cuenta de STApp ya está activa. Iniciá sesión.`,
      headerGradient: "linear-gradient(135deg, #22c55e 0%, #16a34a 100%)",
      content,
      rootDomain,
      footerText: "Recibiste este correo porque acabás de verificar tu cuenta en STApp.",
    }),
  })
}

interface SendPasswordResetEmailParams {
  email: string
  token: string
  nombre: string
  slug: string
}

export async function sendPasswordResetEmail({
  email,
  token,
  nombre,
  slug,
}: SendPasswordResetEmailParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const resetUrl = `https://${slug}.${rootDomain}/reset-password/${token}`
  const nombreSeguro = escapeHtml(nombre)

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding-bottom: 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="background: linear-gradient(135deg, #fef3c7 0%, #fde68a 100%); width: 80px; height: 80px; border-radius: 50%; text-align: center; vertical-align: middle; font-size: 36px;">
                &#128274;
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td align="center">
          <h1 class="text-heading" style="color: #1f2937; font-size: 24px; font-weight: 700; margin: 0 0 8px 0;">
            Restablecer contraseña
          </h1>
        </td>
      </tr>
    </table>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 16px 0 0 0;">
      Hola <strong>${nombreSeguro}</strong>,
    </p>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 8px 0 0 0;">
      Recibimos una solicitud para restablecer la contraseña de tu cuenta.
    </p>

    ${getButton(resetUrl, "Restablecer contraseña", "#f59e0b")}

    ${getInfoCard(`
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td align="center">
            <p class="text-muted" style="color: #6b7280; font-size: 14px; margin: 0;">
              ⏱️ Por seguridad, este enlace expirará en <strong>1 hora</strong>
            </p>
          </td>
        </tr>
      </table>
    `, "#fef3c7")}

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; text-align: center; margin: 0 0 8px 0;">
      ¿El botón no funciona? Copiá y pegá este enlace en tu navegador:
    </p>
    <p class="text-link" style="color: #3b82f6; font-size: 12px; word-break: break-all; text-align: center; margin: 0;">
      ${resetUrl}
    </p>

    ${getDivider()}

    ${getInfoCard(`
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td align="center">
            <p class="text-muted" style="color: #92400e; font-size: 13px; margin: 0;">
              🔒 <strong>Consejo de seguridad:</strong> Si no solicitaste este cambio, ignorá este correo. Tu contraseña actual seguirá siendo válida.
            </p>
          </td>
        </tr>
      </table>
    `, "#fef3c7")}
  `

  return sendEmail({
    to: email,
    subject: "Restablecer contraseña - STApp",
    html: getBaseTemplate({
      preheader: `${nombreSeguro}, usá este enlace para restablecer tu contraseña`,
      headerGradient: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      content,
      rootDomain,
      footerText: "Recibiste este correo porque alguien solicitó restablecer la contraseña de esta cuenta.",
    }),
  })
}

// ============================================
// RESPUESTA DE SOPORTE
// ============================================
interface SendSupportReplyEmailParams {
  email: string
  nombreUsuario: string
  asuntoTicket: string
  contenidoRespuesta: string
  ticketId: string
  slug: string
}

export async function sendSupportReplyEmail({
  email,
  nombreUsuario,
  asuntoTicket,
  contenidoRespuesta,
  ticketId,
  slug,
}: SendSupportReplyEmailParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const ticketUrl = `https://${slug}.${rootDomain}/soporte/${ticketId}`

  const escapedContent = escapeHtml(contenidoRespuesta).replace(/\n/g, "<br>")
  const nombreUsuarioSeguro = escapeHtml(nombreUsuario)
  const asuntoTicketSeguro = escapeHtml(asuntoTicket)

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding-bottom: 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%); width: 80px; height: 80px; border-radius: 50%; text-align: center; vertical-align: middle; font-size: 36px;">
                &#128172;
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td align="center">
          <h1 class="text-heading" style="color: #1f2937; font-size: 24px; font-weight: 700; margin: 0 0 8px 0;">
            Nueva respuesta en tu ticket
          </h1>
        </td>
      </tr>
    </table>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 16px 0 0 0;">
      Hola <strong>${nombreUsuarioSeguro}</strong>,
    </p>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 8px 0 0 0;">
      El equipo de soporte respondió a tu ticket: <strong>${asuntoTicketSeguro}</strong>
    </p>

    ${getInfoCard(`
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <p class="text-muted" style="color: #6b7280; font-size: 12px; margin: 0 0 8px 0; text-transform: uppercase; letter-spacing: 1px;">
              Respuesta del soporte
            </p>
            <p class="text-body" style="color: #374151; font-size: 15px; margin: 0; line-height: 1.6;">
              ${escapedContent}
            </p>
          </td>
        </tr>
      </table>
    `)}

    ${getButton(ticketUrl, "Ver ticket completo")}

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; text-align: center; margin: 0;">
      Podés responder directamente desde la plataforma con el botón de arriba.
    </p>
  `

  return sendEmail({
    to: email,
    subject: `Respuesta a tu ticket: ${asuntoTicket} - STApp`,
    html: getBaseTemplate({
      preheader: `${nombreUsuarioSeguro}, el equipo de soporte respondió a tu ticket`,
      headerGradient: "linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)",
      content,
      rootDomain,
      footerText: "Recibiste este correo porque tenés un ticket de soporte abierto en STApp.",
    }),
  })
}

interface SendCotizacionEmailParams {
  email: string
  nombreCliente: string
  numeroCotizacion: string
  /** Un presupuesto suelto no tiene orden. */
  numeroOrden?: number | null
  total: number
  // Llega como el string ISO de Postgres, no como Date; `formatDateValue`
  // acepta las dos formas desde siempre y el tipo se quedó atrás.
  fechaVencimiento?: Date | string | null
  pdfBuffer: Buffer
  moneda?: string
  zonaHoraria?: string
  nombreTaller: string
  logoUrl?: string | null
  slug?: string | null
  /** Token del enlace público, el mismo que se comparte por WhatsApp. */
  publicToken?: string | null
  /** Casilla del taller: ahí llega lo que responda el cliente. */
  emailTaller?: string | null
  telefonoTaller?: string | null
  /** Lo que encontró el técnico; sin dato no se menciona. */
  diagnostico?: string | null
  /** Informe técnico sin precio: no hay nada que aprobar. */
  esInforme?: boolean
}

export async function sendCotizacionEmail({
  email,
  nombreCliente,
  numeroCotizacion,
  numeroOrden,
  total,
  fechaVencimiento,
  pdfBuffer,
  moneda,
  zonaHoraria,
  nombreTaller,
  logoUrl,
  slug,
  publicToken,
  emailTaller,
  telefonoTaller,
  diagnostico,
  esInforme = false,
}: SendCotizacionEmailParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const formatCurrency = (amount: number) =>
    formatCurrencyValue(amount, (moneda as CurrencyCode) || DEFAULT_CURRENCY)

  const nombreClienteSeguro = escapeHtml(nombreCliente)
  const numeroCotizacionSeguro = escapeHtml(numeroCotizacion)
  const tallerSeguro = escapeHtml(nombreTaller)
  const enlace =
    slug && publicToken ? `https://${slug}.${rootDomain}/cotizacion/${encodeURIComponent(publicToken)}` : null
  const responderA = emailTaller?.trim() || undefined
  const diagnosticoSeguro = escapeHtml(diagnostico?.trim() || "").replace(/\r?\n/g, "<br>")

  const vencimientoText = fechaVencimiento
    ? `📅 Válida hasta el <strong>${formatDateValue(fechaVencimiento, zonaHoraria)}</strong>`
    : "Sin fecha de vencimiento especificada"

  // Sin casilla del taller la respuesta cae en una dirección que nadie lee.
  const consultas = responderA
    ? `Si tenés alguna consulta, respondé este correo: le llega a ${tallerSeguro}.`
    : telefonoTaller
      ? `Si tenés alguna consulta, comunicate con ${tallerSeguro} al ${escapeHtml(telefonoTaller)}.`
      : `Si tenés alguna consulta, comunicate con ${tallerSeguro}.`

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding-bottom: 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%); width: 80px; height: 80px; border-radius: 50%; text-align: center; vertical-align: middle; font-size: 36px;">
                &#128196;
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td align="center">
          <h1 class="text-heading" style="color: #1f2937; font-size: 24px; font-weight: 700; margin: 0 0 8px 0;">
            ${tallerSeguro} te envió ${esInforme ? "un informe" : "un presupuesto"}
          </h1>
        </td>
      </tr>
    </table>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 16px 0 0 0;">
      Hola <strong>${nombreClienteSeguro}</strong>,
    </p>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 8px 0 0 0;">
      ${esInforme ? "Este es el informe técnico" : "Este es el presupuesto"}${numeroOrden ? ` de tu orden <strong>#${numeroOrden}</strong>` : " que nos pediste"}.
    </p>

    ${getInfoCard(`
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${esInforme ? "" : `<tr>
          <td align="center" style="padding-bottom: 16px;">
            <p class="text-muted" style="color: #6b7280; font-size: 13px; margin: 0; text-transform: uppercase; letter-spacing: 1px;">
              Total del presupuesto
            </p>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding-bottom: 16px;">
            <p class="text-heading" style="color: #1f2937; font-size: 36px; font-weight: 700; margin: 0;">
              ${formatCurrency(total)}
            </p>
          </td>
        </tr>`}
        <tr>
          <td align="center">
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td style="padding: 8px 16px; background: #eff6ff; border-radius: 6px; margin-right: 8px;">
                  <p class="text-body" style="color: #1d4ed8; font-size: 13px; margin: 0;">
                    <strong>${esInforme ? "Informe" : "Presupuesto"}:</strong> ${numeroCotizacionSeguro}
                  </p>
                </td>
                ${numeroOrden ? `<td style="width: 8px;"></td>
                <td style="padding: 8px 16px; background: #f3f4f6; border-radius: 6px;">
                  <p class="text-body" style="color: #4b5563; font-size: 13px; margin: 0;">
                    <strong>Orden:</strong> #${numeroOrden}
                  </p>
                </td>` : ""}
              </tr>
            </table>
          </td>
        </tr>
      </table>
    `, "#ffffff")}

    ${diagnosticoSeguro ? getInfoCard(`
      <p class="text-muted" style="color: #6b7280; font-size: 13px; margin: 0 0 8px 0; text-transform: uppercase; letter-spacing: 1px;">
        Diagnóstico
      </p>
      <p class="text-body" style="color: #4b5563; font-size: 15px; line-height: 1.5; margin: 0;">${diagnosticoSeguro}</p>
    `) : ""}

    ${esInforme ? "" : getInfoCard(`
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td align="center">
            <p class="text-muted" style="color: #6b7280; font-size: 14px; margin: 0;">
              ${vencimientoText}
            </p>
          </td>
        </tr>
      </table>
    `)}

    ${enlace ? getButton(enlace, esInforme ? "Ver el informe" : "Ver y aprobar el presupuesto", "#1d4ed8") : getDivider()}

    <p class="text-body" style="color: #4b5563; font-size: 15px; text-align: center; margin: 0;">
      📎 <strong>Adjuntamos el PDF</strong> con el detalle completo.
    </p>

    <p class="text-body" style="color: #4b5563; font-size: 15px; text-align: center; margin: 12px 0 0 0;">
      ${consultas}
    </p>
  `

  return sendEmail({
    to: email,
    // El remitente es "Nombre <casilla>": estos caracteres lo romperían.
    fromName: nombreTaller.replace(/[<>"\r\n]/g, "").trim(),
    replyTo: responderA,
    subject: `${esInforme ? "Informe" : "Presupuesto"} ${numeroCotizacion} de ${nombreTaller}${numeroOrden ? ` - Orden #${numeroOrden}` : ""}`,
    attachments: [
      {
        content: pdfBuffer.toString("base64"),
        filename: `${numeroCotizacion}.pdf`,
        type: "application/pdf",
      },
    ],
    html: getBaseTemplate({
      preheader: esInforme
        ? `${nombreClienteSeguro}, ${tallerSeguro} te envió el informe ${numeroCotizacionSeguro}`
        : `${nombreClienteSeguro}, ${tallerSeguro} te envió el presupuesto ${numeroCotizacionSeguro} por ${formatCurrency(total)}`,
      content,
      rootDomain,
      nombreEncabezado: tallerSeguro,
      logoEncabezado: /^https?:\/\//i.test(logoUrl?.trim() ?? "") ? escapeHtml(logoUrl!.trim()) : null,
      footerText: `Enviado por ${tallerSeguro} a través de STApp.`,
    }),
  })
}

// ============================================
// NOTIFICACIÓN DE NUEVO LEAD (Chatbot)
// ============================================
// ============================================
// EMAIL INDIVIDUAL DESDE ADMIN
// ============================================
interface SendAdminEmailParams {
  to: string
  nombreDestinatario: string
  asunto: string
  contenido: string
  nombreOrganizacion: string
}

export async function sendAdminEmail({
  to,
  nombreDestinatario,
  asunto,
  contenido,
  nombreOrganizacion,
}: SendAdminEmailParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"

  // Todo lo que llega acá lo escribió el usuario del taller: se escapa antes de
  // tocar el HTML. El asunto del correo es texto plano y va sin escapar.
  const escapedContent = escapeHtml(contenido).replace(/\n/g, "<br>")
  const asuntoHtml = escapeHtml(asunto)
  const destinatarioHtml = escapeHtml(nombreDestinatario)
  const organizacionHtml = escapeHtml(nombreOrganizacion)

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center">
          <h1 class="text-heading" style="color: #1f2937; font-size: 24px; font-weight: 700; margin: 0 0 8px 0;">
            ${asuntoHtml}
          </h1>
        </td>
      </tr>
    </table>

    <p class="text-body" style="color: #4b5563; font-size: 16px; margin: 24px 0 0 0;">
      Hola <strong>${destinatarioHtml}</strong>,
    </p>

    <div class="text-body" style="color: #4b5563; font-size: 15px; line-height: 1.7; margin: 16px 0 0 0;">
      ${escapedContent}
    </div>

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; text-align: center; margin: 0;">
      Este mensaje fue enviado por <strong>${organizacionHtml}</strong> a través de STApp.
    </p>
  `

  // Canal de CLIENTE: es correo del taller a su cliente, no de la plataforma.
  return sendCustomer({
    to,
    subject: `${asunto} - ${nombreOrganizacion}`,
    html: getBaseTemplate({
      preheader: `${destinatarioHtml}, tenés un mensaje de ${organizacionHtml}`,
      content,
      rootDomain,
      footerText: `Este correo fue enviado por ${organizacionHtml} a través de STApp.`,
    }),
  })
}

// ============================================
// NOTIFICACIÓN DE NUEVO LEAD (Chatbot)
// ============================================
interface SendNewLeadNotificationParams {
  nombre?: string | null
  email?: string | null
  telefono?: string | null
  empresa?: string | null
  interes?: string | null
  origen: string
}

export async function sendNewLeadNotification({
  nombre,
  email,
  telefono,
  empresa,
  interes,
  origen,
}: SendNewLeadNotificationParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  // Cae a la casilla real, no a EMAIL_FROM: esa es la direccion desde la
  // que se envia (noreply@), nadie lee lo que llega ahi.
  const adminEmail = process.env.LEAD_NOTIFICATION_EMAIL || CONTACT_EMAIL
  const leadsUrl = `https://${rootDomain}/leads`

  // Todo lo que sigue lo escribe un visitante anónimo (chatbot / capture-lead).
  const origenSeguro = escapeHtml(origen)
  const contactDetails = [
    nombre ? `<strong>Nombre:</strong> ${escapeHtml(nombre)}` : null,
    email ? `<strong>Email:</strong> <a href="mailto:${escapeHtml(email)}" style="color: #3b82f6;">${escapeHtml(email)}</a>` : null,
    telefono ? `<strong>Teléfono:</strong> <a href="https://wa.me/${telefono.replace(/\D/g, "")}" style="color: #25D366;">${escapeHtml(telefono)}</a>` : null,
    empresa ? `<strong>Empresa:</strong> ${escapeHtml(empresa)}` : null,
    interes ? `<strong>Interés:</strong> ${escapeHtml(interes)}` : null,
  ]
    .filter(Boolean)
    .map((line) => `<p class="text-body" style="color: #4b5563; font-size: 15px; margin: 4px 0;">${line}</p>`)
    .join("")

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding-bottom: 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td style="background: linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%); width: 80px; height: 80px; border-radius: 50%; text-align: center; vertical-align: middle; font-size: 36px;">
                &#127775;
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td align="center">
          <h1 class="text-heading" style="color: #1f2937; font-size: 24px; font-weight: 700; margin: 0 0 8px 0;">
            Nuevo lead desde ${origenSeguro}
          </h1>
        </td>
      </tr>
    </table>

    <p class="text-body" style="color: #4b5563; font-size: 16px; text-align: center; margin: 16px 0 0 0;">
      Un potencial cliente dejó sus datos de contacto.
    </p>

    ${getInfoCard(`
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <p class="text-muted" style="color: #6b7280; font-size: 12px; margin: 0 0 12px 0; text-transform: uppercase; letter-spacing: 1px;">
              Datos del lead
            </p>
            ${contactDetails}
          </td>
        </tr>
      </table>
    `)}

    ${getButton(leadsUrl, "Ver lead en el panel", "#22c55e")}

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; text-align: center; margin: 0;">
      Respondé lo antes posible para no perder este potencial cliente.
    </p>
  `

  return sendEmail({
    to: adminEmail,
    subject: `Nuevo lead: ${nombre || email || telefono || "Sin identificar"} - STApp`,
    html: getBaseTemplate({
      preheader: `Nuevo lead desde ${origenSeguro}: ${escapeHtml(nombre || email || telefono || "contacto pendiente")}`,
      headerGradient: "linear-gradient(135deg, #22c55e 0%, #16a34a 100%)",
      content,
      rootDomain,
      footerText: "Recibiste este correo porque un potencial cliente dejó sus datos en STApp.",
    }),
  })
}

// ============================================
// FORMULARIO DE CONTACTO DE LA WEB
// ============================================
interface SendContactoEmailParams {
  nombre: string
  email: string
  telefono?: string
  asunto: string
  mensaje: string
}

/** Lanza si el proveedor no aceptó el correo: quien llama no puede decir "enviado". */
export async function sendContactoEmail({ nombre, email, telefono, asunto, mensaje }: SendContactoEmailParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"

  // Todo lo que sigue lo escribe un visitante anónimo.
  const datos = [
    `<strong>Nombre:</strong> ${escapeHtml(nombre)}`,
    `<strong>Email:</strong> ${escapeHtml(email)}`,
    telefono ? `<strong>Teléfono:</strong> ${escapeHtml(telefono)}` : null,
    `<strong>Asunto:</strong> ${escapeHtml(asunto)}`,
  ]
    .filter(Boolean)
    .map((line) => `<p class="text-body" style="color: #4b5563; font-size: 15px; margin: 4px 0;">${line}</p>`)
    .join("")

  const content = `
    <h1 class="text-heading" style="color: #1f2937; font-size: 22px; font-weight: 700; margin: 0 0 8px 0;">
      Consulta desde la web
    </h1>

    ${getInfoCard(datos)}

    <div class="text-body" style="color: #4b5563; font-size: 15px; line-height: 1.7;">
      ${escapeHtml(mensaje).replace(/\r?\n/g, "<br>")}
    </div>
  `

  return sendEmail({
    to: CONTACT_EMAIL,
    replyTo: email,
    subject: `Consulta web: ${asunto.replace(/\s+/g, " ")} - STApp`,
    html: getBaseTemplate({
      preheader: `${escapeHtml(nombre)} escribió desde el formulario de contacto`,
      content,
      rootDomain,
      footerText: "Recibiste este correo porque alguien completó el formulario de contacto. Si lo respondés, le llega a esa persona.",
    }),
  })
}

// ============================================
// DELEGACIÓN ARCA PENDIENTE DE ACEPTAR (aviso al dueño de la plataforma)
// ============================================
interface SendDelegacionArcaPendienteParams {
  organizationId: string
  organizationName: string | null
  /** CUIT del taller (representado), solo dígitos. */
  cuit: string
  puntoVenta: number
  condicionFiscal: string
}

let avisoFallbackPlataformaEmitido = false

/**
 * Un taller guardó una delegación de ARCA: queda "Aceptada: Pendiente" hasta
 * que el dueño de la plataforma la acepta a mano en ARCA. Sin este aviso nadie
 * se entera y el taller espera para siempre.
 */
export async function sendDelegacionArcaPendienteNotification({
  organizationId,
  organizationName,
  cuit,
  puntoVenta,
  condicionFiscal,
}: SendDelegacionArcaPendienteParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const destino = process.env.PLATFORM_NOTIFICATION_EMAIL
  if (!destino && !avisoFallbackPlataformaEmitido) {
    // Una sola vez por instancia: que se vea en los logs sin inundarlos.
    avisoFallbackPlataformaEmitido = true
    console.warn(
      "[email] PLATFORM_NOTIFICATION_EMAIL no está configurada: los avisos de plataforma van a la casilla de contacto"
    )
  }
  const adminEmail = destino || CONTACT_EMAIL

  // El nombre lo escribe el taller: se escapa antes de ir al HTML del mail.
  const nombre = escapeHtml(organizationName || "(sin nombre)")
  const detalle = [
    `<strong>Organización:</strong> ${nombre}`,
    `<strong>ID:</strong> ${escapeHtml(organizationId)}`,
    `<strong>CUIT representado:</strong> ${escapeHtml(cuit)}`,
    `<strong>Punto de venta:</strong> ${puntoVenta}`,
    `<strong>Condición fiscal:</strong> ${escapeHtml(condicionFiscal)}`,
  ]
    .map((line) => `<p class="text-body" style="color: #4b5563; font-size: 15px; margin: 4px 0;">${line}</p>`)
    .join("")

  const paso = (texto: string) =>
    `<li class="text-body" style="color: #4b5563; font-size: 15px; margin: 0 0 10px 0;">${texto}</li>`

  const content = `
    <h1 class="text-heading" style="color: #1f2937; font-size: 22px; font-weight: 700; margin: 0 0 8px 0;">
      Delegación de ARCA para aceptar
    </h1>

    <p class="text-body" style="color: #4b5563; font-size: 16px; margin: 16px 0 0 0;">
      ${nombre} guardó su delegación de Facturación Electrónica. Queda "Aceptada: Pendiente"
      hasta que la aceptes vos en ARCA.
    </p>

    ${getInfoCard(`
      <p class="text-muted" style="color: #6b7280; font-size: 12px; margin: 0 0 12px 0; text-transform: uppercase; letter-spacing: 1px;">
        Datos del taller
      </p>
      ${detalle}
    `)}

    <p class="text-body" style="color: #1f2937; font-size: 15px; font-weight: 600; margin: 24px 0 8px 0;">
      Qué hacer
    </p>
    <ol style="margin: 0; padding-left: 20px;">
      ${paso(
        "Verificá que el CUIT " +
          escapeHtml(cuit) +
          " sea de este taller (razón social en ARCA vs. la organización). Si no lo es, no sigas: rechazalo en el panel."
      )}
      ${paso(
        "Entrá a ARCA con la Clave Fiscal de STApp, abrí la app <strong>Aceptación de Designación</strong> y aceptá la autorización del CUIT " +
          escapeHtml(cuit) +
          "."
      )}
      ${paso(
        "Administrador de Relaciones → <strong>Nueva Relación</strong> → Representado = " +
          escapeHtml(cuit) +
          " → Buscar → ARCA &gt; WebServices &gt; Facturación Electrónica → segundo Buscar → elegí el computador fiscal <strong>stapp-prod</strong> → Confirmar → Confirmar."
      )}
      ${paso(
        "En el panel de superadmin, abrí la organización y tocá <strong>Aprobar CUIT</strong> en Facturación delegada. Hasta entonces el taller no puede facturar."
      )}
    </ol>

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; margin: 0;">
      Mientras no lo apruebes, el taller no puede probar la conexión ni facturar.
    </p>
  `

  return sendEmail({
    to: adminEmail,
    subject: `Aceptar delegación ARCA: ${organizationName || organizationId} - STApp`,
    html: getBaseTemplate({
      preheader: `${nombre} delegó la facturación electrónica y espera que la aceptes`,
      headerGradient: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      content,
      rootDomain,
      footerText: "Recibiste este correo porque un taller guardó una delegación de ARCA en STApp.",
    }),
  })
}

// ============================================
// DELEGACIÓN ARCA APROBADA (aviso al taller)
// ============================================
interface SendDelegacionArcaAprobadaParams {
  email: string
  nombre: string | null
  organizationName: string
  slug: string
  /** CUIT del taller, solo dígitos. */
  cuit: string
}

/** STApp verificó el CUIT del taller: ya puede probar la conexión y empezar a facturar. */
export async function sendDelegacionArcaAprobadaEmail({
  email,
  nombre,
  organizationName,
  slug,
  cuit,
}: SendDelegacionArcaAprobadaParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const url = `https://${slug}.${rootDomain}/configuracion?tab=facturacion#ajuste-arca`
  const saludo = nombre ? `Hola <strong>${escapeHtml(nombre)}</strong>, verificamos` : "Verificamos"
  const cuitSeguro = escapeHtml(cuit)

  const parrafo = (texto: string) =>
    `<p class="text-body" style="color: #4b5563; font-size: 16px; margin: 16px 0 0 0;">${texto}</p>`

  const content = `
    <h1 class="text-heading" style="color: #1f2937; font-size: 22px; font-weight: 700; margin: 0 0 8px 0;">
      Tu facturación electrónica está habilitada
    </h1>

    ${parrafo(
      `${saludo} el CUIT <strong>${cuitSeguro}</strong> de <strong>${escapeHtml(organizationName)}</strong>.`
    )}
    ${parrafo(
      "Falta un solo paso: entrá a <strong>Configuración → IVA y ARCA</strong> y tocá <strong>Probar conexión</strong>. Si da OK, ya podés emitir la factura electrónica desde cada venta."
    )}

    ${getButton(url, "Probar conexión", "#22c55e")}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; margin: 0;">
      ARCA puede tardar unas horas en habilitar la autorización. Si todavía no la reconoce, probá de nuevo más tarde.
    </p>
  `

  return sendEmail({
    to: email,
    subject: "Tu facturación electrónica está habilitada - STApp",
    html: getBaseTemplate({
      preheader: `Verificamos el CUIT ${cuitSeguro}. Probá la conexión y empezá a facturar.`,
      headerGradient: "linear-gradient(135deg, #22c55e 0%, #16a34a 100%)",
      content,
      rootDomain,
      footerText: "Recibiste este correo porque sos administrador de un negocio que activó la facturación electrónica en STApp.",
    }),
  })
}

// ============================================
// ALERTA DIARIA - DIGEST
// ============================================
interface AlertDigestParams {
  to: string
  nombre: string
  organizationName: string
  slug: string
  alertas: Array<{
    tipo: string
    titulo: string
    detalle: string
    cantidad: number
    icono: string
  }>
  moneda: string
}

export async function sendAlertDigestEmail({
  to,
  nombre,
  organizationName,
  slug,
  alertas,
  moneda,
}: AlertDigestParams) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const dashboardUrl = `https://${slug}.${rootDomain}/dashboard`

  const iconColors: Record<string, string> = {
    INVENTARIO_BAJO: "#ef4444",
    FECHA_VENCIDA: "#f59e0b",
    DEUDA_PENDIENTE: "#f97316",
  }

  const iconEmojis: Record<string, string> = {
    INVENTARIO_BAJO: "📦",
    FECHA_VENCIDA: "⏰",
    DEUDA_PENDIENTE: "💰",
  }

  const alertCards = alertas.map((alerta) => {
    const color = iconColors[alerta.tipo] || "#6b7280"
    const emoji = iconEmojis[alerta.tipo] || "🔔"
    return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 12px;">
        <tr>
          <td style="background-color: ${color}10; padding: 16px 20px; border-radius: 10px; border-left: 4px solid ${color};">
            <p style="margin: 0 0 4px 0; font-size: 15px; font-weight: 600; color: #1f2937;">
              ${emoji} ${escapeHtml(alerta.titulo)}
            </p>
            <p class="text-muted" style="margin: 0; font-size: 13px; color: #6b7280;">
              ${escapeHtml(alerta.detalle)}
            </p>
          </td>
        </tr>
      </table>
    `
  }).join("")

  const content = `
    <h1 class="text-heading" style="color: #1f2937; font-size: 22px; font-weight: 700; margin: 0 0 8px 0;">
      Resumen de alertas
    </h1>
    <p class="text-body" style="color: #4b5563; font-size: 15px; margin: 0 0 24px 0;">
      Hola ${escapeHtml(nombre)}, estas son las alertas pendientes en <strong>${escapeHtml(organizationName)}</strong>:
    </p>

    ${alertCards}

    ${getButton(dashboardUrl, "Ver dashboard", "#3b82f6")}

    ${getDivider()}

    <p class="text-muted" style="color: #9ca3af; font-size: 13px; text-align: center; margin: 0;">
      Revisá estas alertas para mantener tu taller al día.
    </p>
  `

  return sendEmail({
    to,
    subject: `${alertas.length} alerta${alertas.length > 1 ? "s" : ""} en ${organizationName} - STApp`,
    html: getBaseTemplate({
      preheader: escapeHtml(alertas.map((a) => a.titulo).join(" | ")),
      headerGradient: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
      content,
      rootDomain,
      footerText: "Recibís este resumen diario porque sos administrador del taller.",
    }),
  })
}

import { supabaseAdmin } from "@/lib/supabase"
import { sendCustomer, proveedorCliente } from "@/lib/email/index"
import { formatDateValue } from "@/lib/timezone"
import { enlaceSeguimiento, generateWhatsAppMessage, formatEstado, resolvePlantillaForTipo } from "@/lib/notifications/whatsapp-message"
import { formatMontoPublico } from "@/lib/monto-publico"
import { escapeHtml } from "@/lib/escape-html"
import { encabezadoTaller } from "@/lib/email/encabezado-taller"
import { detalleGarantiaCliente, venceTextoCliente } from "@/lib/garantias/aviso-texto"
import { esAvisoDeEstadoOmitido } from "@/lib/notifications/avisos-estado"
import { ordenEnAlcance, resolverAlcanceOrdenes } from "@/lib/ordenes/alcance-lectura"
import { centralConectado } from "@/lib/whatsapp/conectado"

type NotificationType =
  | "CAMBIO_ESTADO"
  | "PRESUPUESTO_DEFINIDO"
  | "GARANTIA_CREADA"
  | "RECORDATORIO_RETIRO"
  | "REINGRESO_GARANTIA"
  | "GARANTIA_POR_VENCER"

/**
 * Tipos que NO generan aviso in-app para el equipo: el aviso de garantía por
 * vencer sale en lote desde un cron (uno por garantía) y llenaría la campanita;
 * el equipo ya las ve en la pestaña Por vencer de /garantias.
 */
const SIN_AVISO_IN_APP: ReadonlySet<NotificationType> = new Set(["GARANTIA_POR_VENCER"])

/**
 * Tipos cuyo aviso in-app dice "se le avisó al cliente": si ningún canal salió
 * (ni quedó pendiente de envío manual), el aviso al equipo sería mentira.
 */
const IN_APP_SOLO_SI_SALIO: ReadonlySet<NotificationType> = new Set(["RECORDATORIO_RETIRO"])

/**
 * Qué pasó con cada canal. null = no se intentó (canal apagado, sin dato de
 * contacto, el cliente no acepta WhatsApp). PENDIENTE = WhatsApp sin API
 * conectada: queda el link wa.me para que el taller lo mande a mano.
 */
export interface ResultadoNotificacion {
  email: "ENVIADO" | "FALLIDO" | null
  whatsapp: "ENVIADO" | "FALLIDO" | "PENDIENTE" | null
}

/** true si el aviso salió por algún canal o quedó listo para mandarlo a mano. */
export function notificacionSalio(r: ResultadoNotificacion | null | undefined): boolean {
  return r?.email === "ENVIADO" || r?.whatsapp === "ENVIADO" || r?.whatsapp === "PENDIENTE"
}

/** true si al cliente no le llegó nada y lo único que hay es un WhatsApp para mandar a mano. */
export function quedoPendiente(r: ResultadoNotificacion | null | undefined): boolean {
  return r?.whatsapp === "PENDIENTE" && r.email !== "ENVIADO"
}

interface NotificationParams {
  organizationId: string
  sucursalId?: string | null
  ordenId?: string
  garantiaId?: string
  clienteId: string
  tipo: NotificationType
  context: {
    organizationName: string
    organizationSlug?: string | null
    moneda?: string
    zonaHoraria?: string
    cliente: {
      id: string
      nombre: string
      email?: string | null
      telefono: string
    }
    orden?: {
      id: string
      numeroOrden: number
      dispositivo: string
      estado: string
      estadoAnterior?: string
      presupuesto?: number | null
      fechaCompletado?: string | null
      publicToken?: string | null
      tecnicoId?: string | null
    }
    garantia?: {
      id: string
      diasValidez: number
      fechaVencimiento: string
      origen?: "REPARACION" | "VENTA"
      descripcion?: string | null
      numeroGarantia?: string | null
      diasRestantes?: number
    }
    pago?: {
      monto: number
      metodoPago?: string
      fechaPago?: string | Date
      saldoPendiente?: number
      linkPago?: string
    }
    repuesto?: {
      nombre: string
      disponible?: boolean
    }
    demora?: {
      motivo: string
      nuevaFechaEstimada?: string | Date
    }
    promocion?: {
      titulo: string
      descripcion: string
      descuento?: string
      validoHasta?: string | Date
    }
  }
}

/**
 * Enviar notificación directamente.
 * Se ejecuta como fire-and-forget desde las API routes.
 */
export async function sendNotificationDirect(params: NotificationParams): Promise<ResultadoNotificacion> {
  const { organizationId, sucursalId, ordenId, garantiaId, clienteId, tipo, context } = params
  const resultado: ResultadoNotificacion = { email: null, whatsapp: null }

  // Obtener configuración de la organización
  const { data: orgConfig } = await supabaseAdmin
    .from("organizations")
    .select("notificaciones_email, notificaciones_whatsapp, plantillas_whatsapp, pais, avisos_estado_omitidos, logo_url")
    .eq("id", organizationId)
    .single()

  if (!orgConfig) {
    console.error("sendNotificationDirect: Organization not found", organizationId)
    return resultado
  }

  // La org eligió no avisarle al cliente en este estado (mig. 447): no sale ni
  // email ni WhatsApp. El aviso interno (in-app y push) se mantiene.
  const avisoClienteOmitido = esAvisoDeEstadoOmitido(tipo, context.orden?.estado, orgConfig.avisos_estado_omitidos)

  // Enviar email si está habilitado
  if (!avisoClienteOmitido && orgConfig.notificaciones_email && context.cliente.email) {
    try {
      const { subject, html } = generateEmailContent(tipo, context, orgConfig.logo_url)

      const result = await sendCustomer({
        to: context.cliente.email,
        subject,
        html,
        fromName: context.organizationName,
      })
      resultado.email = "ENVIADO"

      // Un error silencioso aca no lanza excepcion: el correo ya salio, pero
      // la linea del timeline nunca se registra y no queda ningun otro
      // sintoma visible (ver migracion 321 y el hazard de orden de despliegue).
      const { error: logError } = await supabaseAdmin.from("notification_logs").insert({
        organization_id: organizationId,
        orden_id: ordenId,
        garantia_id: garantiaId,
        cliente_id: clienteId,
        tipo,
        canal: "EMAIL",
        estado: "ENVIADO",
        destinatario: context.cliente.email,
        asunto: subject,
        contenido: html,
        error_message: null,
        provider_message_id: result.id,
        proveedor: result.proveedor,
        metadata: JSON.stringify({ messageId: result.id, provider: result.proveedor }),
      })
      if (logError) {
        console.error("sendNotificationDirect: no se pudo registrar el envio de email", logError.message)
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : "Unknown error"
      console.error("sendNotificationDirect: Email error", errorMsg)
      resultado.email = "FALLIDO"
      const { error: logError } = await supabaseAdmin.from("notification_logs").insert({
        organization_id: organizationId,
        orden_id: ordenId,
        garantia_id: garantiaId,
        cliente_id: clienteId,
        tipo,
        canal: "EMAIL",
        estado: "FALLIDO",
        destinatario: context.cliente.email!,
        asunto: generateEmailContent(tipo, context, orgConfig.logo_url).subject,
        contenido: "",
        error_message: errorMsg,
        proveedor: proveedorCliente(),
      })
      if (logError) {
        console.error("sendNotificationDirect: no se pudo registrar el envio fallido de email", logError.message)
      }
    }
  }

  // WhatsApp si está habilitado
  let aceptaWhatsapp = true
  if (clienteId && !avisoClienteOmitido) {
    const { data: cli } = await supabaseAdmin
      .from("clientes")
      .select("acepta_whatsapp")
      .eq("id", clienteId)
      .single()
    aceptaWhatsapp = cli?.acepta_whatsapp ?? true
  }

  if (!avisoClienteOmitido && orgConfig.notificaciones_whatsapp && context.cliente.telefono && aceptaWhatsapp) {
    try {
      const { resolveWhatsAppSender } = await import("@/lib/whatsapp/resolve-sender")
      const sender = await resolveWhatsAppSender(organizationId, sucursalId)

      const { data: waConfig } = await supabaseAdmin
        .from("whatsapp_config")
        .select("provider, is_configured, is_verified, evolution_connection_state")
        .eq("organization_id", organizationId)
        .single()

      // La sucursal conectada puede enviar por API aunque el central no esté configurado.
      const canSendViaApi = sender.scope === "sucursal" || centralConectado(waConfig)

      if (canSendViaApi) {
        const { sendWhatsAppText } = await import("@/lib/whatsapp/providers")

        // Texto del mensaje: catálogo como única fuente de verdad (override de la org
        // si existe, si no el defaultText del catálogo por estado). La función ya
        // cae al catálogo cuando no hay override, y generateWhatsAppMessage es el
        // último fallback genérico para tipos sin entrada en el catálogo.
        const resolvedText = resolvePlantillaForTipo(tipo, context, orgConfig.plantillas_whatsapp)
        const fallbackText = resolvedText ?? generateWhatsAppMessage(tipo, context)

        const result = await sendWhatsAppText(
          organizationId,
          context.cliente.telefono,
          fallbackText,
          sender.scope === "sucursal" ? { instanceNameOverride: sender.instanceName } : undefined
        )
        resultado.whatsapp = result.success ? "ENVIADO" : "FALLIDO"

        const { error: logError } = await supabaseAdmin.from("notification_logs").insert({
          organization_id: organizationId,
          orden_id: ordenId,
          garantia_id: garantiaId,
          cliente_id: clienteId,
          tipo,
          canal: "WHATSAPP",
          estado: result.success ? "ENVIADO" : "FALLIDO",
          destinatario: context.cliente.telefono,
          contenido: fallbackText,
          // llegoAlProveedor + senderScope: lo que lee el health check para no contar
          // como sesión caída un teléfono inválido ni un fallo de otra instancia.
          metadata: JSON.stringify({
            messageId: result.messageId,
            viaApi: true,
            provider: result.provider,
            senderScope: sender.scope,
            llegoAlProveedor: result.llegoAlProveedor === true,
            ...(result.numeroSinWhatsapp ? { numeroSinWhatsapp: true } : {}),
          }),
          error_message: result.error || null,
        })
        if (logError) {
          console.error("sendNotificationDirect: no se pudo registrar el envio de WhatsApp", logError.message)
        }

        if (result.success) {
          await supabaseAdmin.from("whatsapp_messages").insert({
            organization_id: organizationId,
            whatsapp_message_id: result.messageId,
            phone_number: context.cliente.telefono,
            status: "sent",
          })
        }
      } else {
        // Fallback: generar URL
        const resolvedText = resolvePlantillaForTipo(tipo, context, orgConfig.plantillas_whatsapp)
        const message = resolvedText ?? generateWhatsAppMessage(tipo, context)
        const { formatPhoneForWhatsApp } = await import("@/lib/notifications/whatsapp-templates")
        const formattedPhone = formatPhoneForWhatsApp(context.cliente.telefono, orgConfig.pais)
        const whatsappUrl = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(message)}`

        const { error: logError } = await supabaseAdmin.from("notification_logs").insert({
          organization_id: organizationId,
          orden_id: ordenId,
          garantia_id: garantiaId,
          cliente_id: clienteId,
          tipo,
          canal: "WHATSAPP",
          estado: "PENDIENTE",
          destinatario: context.cliente.telefono,
          contenido: message,
          metadata: JSON.stringify({ whatsappUrl }),
        })
        resultado.whatsapp = "PENDIENTE"
        if (logError) {
          console.error("sendNotificationDirect: no se pudo registrar el envio pendiente de WhatsApp", logError.message)
        }
      }
    } catch (error) {
      console.error("sendNotificationDirect: WhatsApp error", error)
      if (resultado.whatsapp === null) resultado.whatsapp = "FALLIDO"
    }
  }

  // Crear notificaciones in-app
  if (SIN_AVISO_IN_APP.has(tipo)) return resultado
  if (IN_APP_SOLO_SI_SALIO.has(tipo) && !notificacionSalio(resultado)) return resultado
  try {
    const { data: activos } = await supabaseAdmin
      .from("users")
      .select("id, rol, sucursal_id")
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .is("acceso_bloqueado_at", null)

    if (activos && activos.length > 0) {
      const users = await soloQuienesVenLaOrden(activos, organizationId, ordenId)
      const targetUsers = users.filter((u) => {
        if (u.rol === "ADMIN") return true
        if (u.rol === "VENDEDOR" && ["CAMBIO_ESTADO", "PRESUPUESTO_DEFINIDO"].includes(tipo)) return true
        if (u.rol === "TECNICO" && tipo === "CAMBIO_ESTADO") return true
        return false
      })

      if (targetUsers.length > 0) {
        const { title, body, icon } = generateInAppContent(tipo, context, quedoPendiente(resultado))
        const actionUrl = ordenId ? `/ordenes/${ordenId}` : null

        const notifications = targetUsers.map((user) => ({
          organization_id: organizationId,
          user_id: user.id,
          title,
          body,
          type: tipo,
          icon,
          action_url: actionUrl,
          orden_id: ordenId || null,
          cliente_id: clienteId || null,
        }))

        await supabaseAdmin.from("user_notifications").insert(notifications)
      }

      // Push: lo manda el barrido /api/cron/avisos-push a partir de las filas de arriba.
    }
  } catch (error) {
    console.error("sendNotificationDirect: In-app notification error", error)
  }

  return resultado
}

interface UsuarioAvisable {
  id: string
  rol: string
  sucursal_id?: string | null
}

/**
 * Deja a quienes pueden ver la orden según la regla de lectura del resto del
 * sistema (lib/ordenes/alcance-lectura): al resto el aviso le mostraba el
 * cliente y el equipo de otra sucursal, con un enlace que no podía abrir.
 *
 * Sin orden, o si no se pudo leer, no se filtra: mejor un aviso de más.
 */
async function soloQuienesVenLaOrden<U extends UsuarioAvisable>(
  users: U[],
  organizationId: string,
  ordenId: string | null | undefined
): Promise<U[]> {
  if (!ordenId || users.every((u) => u.rol === "ADMIN")) return users

  const { data: orden } = await supabaseAdmin
    .from("ordenes_servicio")
    .select("sucursal_id, tecnico_id")
    .eq("id", ordenId)
    .eq("organization_id", organizationId)
    .maybeSingle()
  if (!orden?.sucursal_id) return users

  return users.filter((u) =>
    ordenEnAlcance(
      resolverAlcanceOrdenes({
        role: u.rol,
        userId: u.id,
        sucursalId: u.sucursal_id ?? null,
        verTodas: u.rol === "ADMIN",
      }),
      orden
    )
  )
}

// --- Generadores de contenido ---

function montoPresupuesto(context: NotificationParams["context"]): string {
  return formatMontoPublico(context.orden?.presupuesto ?? 0, context.moneda)
}

function generateInAppContent(
  tipo: string,
  context: NotificationParams["context"],
  pendiente: boolean
): { title: string; body: string; icon: string } {
  switch (tipo) {
    case "CAMBIO_ESTADO":
      return {
        title: `Orden #${context.orden?.numeroOrden} - ${formatEstado(context.orden?.estado || "")}`,
        body: `${context.cliente.nombre} - ${context.orden?.dispositivo}`,
        icon: "clipboard-list",
      }
    case "PRESUPUESTO_DEFINIDO":
      return {
        title: `Presupuesto definido - Orden #${context.orden?.numeroOrden}`,
        body: `${context.cliente.nombre} - ${montoPresupuesto(context)}`,
        icon: "receipt",
      }
    case "GARANTIA_CREADA":
      return {
        title: `Garantía creada - Orden #${context.orden?.numeroOrden}`,
        body: `${context.cliente.nombre} - ${context.garantia?.diasValidez} días`,
        icon: "shield",
      }
    case "REINGRESO_GARANTIA":
      return {
        title: `Re-ingreso por garantía - Orden #${context.orden?.numeroOrden}`,
        body: `${context.cliente.nombre} - ${context.orden?.dispositivo}`,
        icon: "shield",
      }
    case "GARANTIA_POR_VENCER":
      return {
        title: "Aviso de garantía por vencer enviado",
        body: `${context.cliente.nombre} - ${detalleGarantiaCliente(context.garantia, context.orden)}`,
        icon: "shield",
      }
    case "RECORDATORIO_RETIRO":
      return {
        title: `${pendiente ? "Falta enviar el recordatorio" : "Recordatorio"} de retiro - Orden #${context.orden?.numeroOrden}`,
        body: `${context.cliente.nombre} - ${context.orden?.dispositivo}`,
        icon: "clock",
      }
    default:
      return { title: "Nueva notificación", body: context.cliente.nombre, icon: "bell" }
  }
}

export function generateEmailContent(
  tipo: string,
  context: NotificationParams["context"],
  logoUrl?: string | null
): { subject: string; html: string } {
  const baseStyle = `
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    max-width: 600px;
    margin: 0 auto;
    padding: 20px;
  `

  // Escape all client-controlled string fields before interpolating into HTML.
  // Numeric fields (numeroOrden, presupuesto, diasValidez) are left as-is —
  // they are safe but the escapeHtml wrapper is harmless for strings.
  const nombre = escapeHtml(context.cliente.nombre)
  const orgName = escapeHtml(context.organizationName)
  const encabezado = encabezadoTaller(context.organizationName, logoUrl)
  const dispositivo = escapeHtml(context.orden?.dispositivo)
  const estado = escapeHtml(formatEstado(context.orden?.estado || ""))
  const fechaVencimiento = escapeHtml(
    formatDateValue(context.garantia?.fechaVencimiento ?? "", context.zonaHoraria)
  )

  switch (tipo) {
    case "CAMBIO_ESTADO":
      return {
        subject: `Orden #${context.orden?.numeroOrden} - Estado actualizado`,
        html: `
          <div style="${baseStyle}">${encabezado}
            <h2>Hola ${nombre}</h2>
            <p>Tu orden <strong>#${context.orden?.numeroOrden}</strong> ha cambiado de estado.</p>
            <p>
              <strong>Dispositivo:</strong> ${dispositivo}<br>
              <strong>Nuevo estado:</strong> ${estado}
            </p>
            <p>Gracias por confiar en ${orgName}.</p>
          </div>
        `,
      }
    case "PRESUPUESTO_DEFINIDO": {
      const enlace = enlaceSeguimiento(context)
      // La página de seguimiento solo deja responder una orden que espera aprobación.
      const puedeResponder = !!enlace && context.orden?.estado === "PRESUPUESTADO"
      return {
        subject: `Orden #${context.orden?.numeroOrden} - Presupuesto definido`,
        html: `
          <div style="${baseStyle}">${encabezado}
            <h2>Hola ${nombre}</h2>
            <p>Se ha definido el presupuesto para tu orden <strong>#${context.orden?.numeroOrden}</strong>.</p>
            <p>
              <strong>Dispositivo:</strong> ${dispositivo}<br>
              <strong>Presupuesto:</strong> ${escapeHtml(montoPresupuesto(context))}
            </p>
            ${puedeResponder ? "<p>Podés ver el detalle y aprobarlo o rechazarlo desde acá:</p>" : ""}
            ${enlace ? `<p><a href="${escapeHtml(enlace)}" style="display: inline-block; padding: 12px 20px; background: #1f2937; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: 600;">${puedeResponder ? "Ver el presupuesto" : "Ver mi orden"}</a></p>` : ""}
            ${puedeResponder ? "" : `<p>Para confirmar si querés seguir con la reparación, comunicate con ${orgName}.</p>`}
            <p>Gracias por confiar en ${orgName}.</p>
          </div>
        `,
      }
    }
    case "GARANTIA_CREADA":
      return {
        subject: `Orden #${context.orden?.numeroOrden} - Garantía activa`,
        html: `
          <div style="${baseStyle}">${encabezado}
            <h2>Hola ${nombre}</h2>
            <p>Tu reparación ha sido completada y se ha creado una garantía.</p>
            <p>
              <strong>Orden:</strong> #${context.orden?.numeroOrden}<br>
              <strong>Dispositivo:</strong> ${dispositivo}<br>
              <strong>Días de garantía:</strong> ${context.garantia?.diasValidez}<br>
              <strong>Vencimiento:</strong> ${fechaVencimiento}
            </p>
            <p>Guardá este correo como comprobante de tu garantía.</p>
            <p>Gracias por confiar en ${orgName}.</p>
          </div>
        `,
      }
    case "REINGRESO_GARANTIA":
      // context.orden es la orden NUEVA (la del re-ingreso), no la original.
      return {
        subject: `Orden #${context.orden?.numeroOrden} - Re-ingreso por garantía`,
        html: `
          <div style="${baseStyle}">${encabezado}
            <h2>Hola ${nombre}</h2>
            <p>Aceptamos tu reclamo de garantía: tu equipo reingresó y lo vamos a revisar sin costo.</p>
            <p>
              <strong>Orden de re-ingreso:</strong> #${context.orden?.numeroOrden}<br>
              <strong>Equipo:</strong> ${dispositivo}
            </p>
            <p>Te avisamos cuando esté listo.</p>
            <p>Gracias por confiar en ${orgName}.</p>
          </div>
        `,
      }
    case "GARANTIA_POR_VENCER": {
      const detalle = escapeHtml(detalleGarantiaCliente(context.garantia, context.orden))
      const vence = escapeHtml(venceTextoCliente(context.garantia?.diasRestantes))
      return {
        subject: `Tu garantía vence el ${formatDateValue(context.garantia?.fechaVencimiento ?? "", context.zonaHoraria)}`,
        html: `
          <div style="${baseStyle}">${encabezado}
            <h2>Hola ${nombre}</h2>
            <p>Te escribimos de ${orgName} para avisarte que la garantía de ${detalle} ${vence}.</p>
            <p>
              <strong>Vigente hasta:</strong> ${fechaVencimiento}
            </p>
            <p>Si notás alguna falla, acercate antes de esa fecha con el equipo y tu comprobante para que lo revisemos sin cargo.</p>
            <p>Gracias por confiar en ${orgName}.</p>
          </div>
        `,
      }
    }
    case "RECORDATORIO_RETIRO":
      return {
        subject: `Recordatorio: tu dispositivo está listo para retirar`,
        html: `
          <div style="${baseStyle}">${encabezado}
            <h2>Hola ${nombre}</h2>
            <p>Te recordamos que tu dispositivo ya está listo para ser retirado.</p>
            <p>
              <strong>Orden:</strong> #${context.orden?.numeroOrden}<br>
              <strong>Dispositivo:</strong> ${dispositivo}
            </p>
            <p>Te esperamos en ${orgName}.</p>
          </div>
        `,
      }
    default:
      return {
        subject: `Notificación de ${orgName}`,
        html: `<div style="${baseStyle}">${encabezado}<p>Tenés una nueva notificación.</p></div>`,
      }
  }
}


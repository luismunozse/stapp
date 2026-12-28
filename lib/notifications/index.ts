import { supabaseAdmin } from "@/lib/supabase"
import { aplicarAlcanceOrdenes, type AlcanceOrdenes } from "@/lib/ordenes/alcance-lectura"
import { sendCustomer, proveedorCliente } from "@/lib/email/index"
import {
  NotificationType,
  NotificationChannel,
  NotificationContext,
  NotificationResult,
  NotificationConfig,
} from "./types"
import { resolveTerminologia } from "@/lib/terminologia"
import { generateEmailByType } from "./email-templates"
import { getWhatsAppTemplates, generateWhatsAppUrl } from "./whatsapp-templates"

export class NotificationService {
  private organizationId: string
  private config: NotificationConfig | null = null

  constructor(organizationId: string) {
    this.organizationId = organizationId
  }

  async getConfig(): Promise<NotificationConfig> {
    if (this.config) return this.config

    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("notificaciones_email, notificaciones_whatsapp, dias_recordatorio, pais")
      .eq("id", this.organizationId)
      .single()

    this.config = {
      emailEnabled: org?.notificaciones_email ?? true,
      whatsappEnabled: org?.notificaciones_whatsapp ?? true,
      diasRecordatorio: org?.dias_recordatorio ?? 3,
      pais: org?.pais ?? null,
    }

    return this.config
  }

  async sendNotification(
    type: NotificationType,
    context: NotificationContext,
    channels: NotificationChannel[] = ["EMAIL"]
  ): Promise<NotificationResult[]> {
    const config = await this.getConfig()
    const results: NotificationResult[] = []

    for (const channel of channels) {
      if (channel === "EMAIL" && config.emailEnabled) {
        const result = await this.sendEmail(type, context)
        results.push(result)
      }

      if (channel === "WHATSAPP" && config.whatsappEnabled) {
        const result = await this.generateWhatsAppLink(type, context)
        results.push(result)
      }
    }

    return results
  }

  private async sendEmail(
    type: NotificationType,
    context: NotificationContext
  ): Promise<NotificationResult> {
    if (!context.cliente.email) {
      return {
        success: false,
        channel: "EMAIL",
        error: "Cliente sin email registrado",
      }
    }

    // Calcular dias completado para recordatorio de retiro
    const fechaCompletado = context.orden?.fechaCompletado
    const diasCompletado = fechaCompletado
      ? Math.floor(
          (Date.now() - new Date(fechaCompletado).getTime()) /
            (1000 * 60 * 60 * 24)
        )
      : 0

    const emailContent = generateEmailByType(type, context, { diasCompletado })

    if (!emailContent) {
      return {
        success: false,
        channel: "EMAIL",
        error: `Tipo de notificación "${type}" no tiene plantilla de email`,
      }
    }

    try {
      const result = await sendCustomer({
        to: context.cliente.email,
        subject: emailContent.subject,
        html: emailContent.html,
      })

      const messageId = (result as { id?: string } | null)?.id

      await this.logNotification({
        type,
        channel: "EMAIL",
        context,
        success: true,
        messageId,
        proveedor: result.proveedor,
        content: emailContent.html,
        subject: emailContent.subject,
      })

      return {
        success: true,
        channel: "EMAIL",
        messageId,
      }
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : "Error desconocido"

      await this.logNotification({
        type,
        channel: "EMAIL",
        context,
        success: false,
        error: errorMessage,
        proveedor: proveedorCliente(),
        content: emailContent.html,
        subject: emailContent.subject,
      })

      return {
        success: false,
        channel: "EMAIL",
        error: errorMessage,
      }
    }
  }

  private async generateWhatsAppLink(
    type: NotificationType,
    context: NotificationContext
  ): Promise<NotificationResult> {
    const templates = getWhatsAppTemplates(context)

    // Seleccionar plantilla segun tipo
    const templateMap: Record<NotificationType, string> = {
      // Flujo operativo core
      CAMBIO_ESTADO: "estado_actual",
      PRESUPUESTO_DEFINIDO: "presupuesto",
      GARANTIA_CREADA: "garantia",
      RECORDATORIO_RETIRO: "listo_retirar",
      // Pre-venta y captación
      BIENVENIDA_CLIENTE: "bienvenida_cliente",
      RESPUESTA_CONSULTA: "respuesta_consulta",
      // Cobranza y pagos
      RECORDATORIO_PAGO: "recordatorio_pago",
      CONFIRMACION_PAGO: "confirmacion_pago",
      LINK_PAGO: "link_pago",
      // Retención y fidelización
      MANTENIMIENTO_PREVENTIVO: "mantenimiento_preventivo",
      PROMOCION: "promocion",
      ENCUESTA_SATISFACCION: "encuesta_satisfaccion",
      FELICITACION: "felicitacion",
      // Operativo avanzado
      SOLICITUD_INFO: "solicitud_info",
      REPUESTO_DISPONIBLE: "repuesto_disponible",
      REPUESTO_NO_DISPONIBLE: "repuesto_no_disponible",
      AVISO_DEMORA: "aviso_demora",
      REINGRESO_GARANTIA: "reingreso_garantia",
      // El aviso automático sale por el cron; a mano, el mensaje de la garantía.
      GARANTIA_POR_VENCER: "garantia",
      // Recuperación
      CLIENTE_INACTIVO: "cliente_inactivo",
      SEGUIMIENTO_PRESUPUESTO_RECHAZADO: "seguimiento_presupuesto_rechazado",
    }
    const templateId = templateMap[type] || "seguimiento"

    const template =
      templates.find((t) => t.id === templateId) || templates[0]

    if (!template) {
      return {
        success: false,
        channel: "WHATSAPP",
        error: "No hay plantillas disponibles",
      }
    }

    const whatsappUrl = generateWhatsAppUrl(
      context.cliente.telefonoContacto || context.cliente.telefono,
      template.mensaje,
      (await this.getConfig()).pais
    )

    // Registrar como pendiente (se marca enviado cuando el usuario hace click)
    await this.logNotification({
      type,
      channel: "WHATSAPP",
      context,
      success: true,
      content: template.mensaje,
    })

    return {
      success: true,
      channel: "WHATSAPP",
      whatsappUrl,
    }
  }

  private async logNotification(params: {
    type: NotificationType
    channel: NotificationChannel
    context: NotificationContext
    success: boolean
    messageId?: string
    proveedor?: string
    error?: string
    content: string
    subject?: string
  }): Promise<void> {
    try {
      // supabase-js devuelve los errores de PostgREST como valor, no los
      // lanza: sin destructurar `error` acá, un insert que falla (por
      // ejemplo por una migracion pendiente) no dispara el catch y la
      // entrada del timeline se pierde sin ningun otro sintoma.
      const { error } = await supabaseAdmin.from("notification_logs").insert({
        organization_id: this.organizationId,
        orden_id: params.context.orden?.id || null,
        garantia_id: params.context.garantia?.id || null,
        cliente_id: params.context.cliente.id,
        tipo: params.type,
        canal: params.channel,
        estado: params.success ? "ENVIADO" : "FALLIDO",
        destinatario:
          params.channel === "EMAIL"
            ? params.context.cliente.email || ""
            : params.context.cliente.telefonoContacto || params.context.cliente.telefono,
        asunto: params.subject || null,
        contenido: params.content,
        error_message: params.error || null,
        provider_message_id: params.messageId || null,
        proveedor: params.proveedor || "envialosimple",
        metadata: JSON.stringify({
          messageId: params.messageId,
          ordenNumero: params.context.orden?.numeroOrden,
        }),
      })
      if (error) {
        console.error("logNotification: no se pudo registrar el envio", error.message)
      }
    } catch (err) {
      console.error("Error logging notification:", err)
    }
  }

  // Metodo para obtener historial de notificaciones
  //
  // `alcance` (omit for the unfiltered history) narrows the rows to those whose
  // order is in the caller's read scope. A lookup by `ordenId` is expected to have
  // been checked against the scope by the caller already.
  async getNotificationHistory(ordenId?: string, limit = 50, alcance?: AlcanceOrdenes) {
    const construir = (ordenInner: boolean) =>
      supabaseAdmin
        .from("notification_logs")
        .select(`
        id, tipo, canal, estado, destinatario, asunto, error_message, created_at, metadata,
        estado_entrega, delivered_at, bounced_at, bounce_tipo, proveedor,
        ordenes_servicio${ordenInner ? "!inner" : ""} (numero_orden),
        clientes (nombre)
      `)
        .eq("organization_id", this.organizationId)
        .order("created_at", { ascending: false })
        .limit(limit)

    if (ordenId || !alcance || alcance.tipo === "todas") {
      let query = construir(false)
      if (ordenId) {
        query = query.eq("orden_id", ordenId)
      }
      const { data } = await query
      return (data || []).map(conEnlacePendiente)
    }

    // Rows with no order keep their behavior; rows with an order only show when that
    // order is in scope. PostgREST cannot express "no order OR order in scope" in
    // one query, so fetch both sides and merge.
    const [sinOrden, conOrden] = await Promise.all([
      construir(false).is("orden_id", null),
      aplicarAlcanceOrdenes(construir(true), alcance, { referencedTable: "ordenes_servicio" }),
    ])
    return [...(sinOrden.data || []), ...(conOrden.data || [])]
      .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, limit)
      .map(conEnlacePendiente)
  }
}

/** Deja afuera los datos internos del envío; de un WhatsApp sin enviar conserva el enlace para mandarlo. */
function conEnlacePendiente({ metadata, ...log }: Record<string, any>) {
  if (log.canal !== "WHATSAPP" || log.estado !== "PENDIENTE") return log
  try {
    const datos = typeof metadata === "string" ? JSON.parse(metadata) : metadata
    return datos?.whatsappUrl ? { ...log, whatsappUrl: datos.whatsappUrl as string } : log
  } catch {
    return log
  }
}

// Helper para crear contexto desde orden
export async function createNotificationContext(
  ordenId: string
): Promise<NotificationContext | null> {
  const { data: orden } = await supabaseAdmin
    .from("ordenes_servicio")
    .select(`
      *,
      clientes (*),
      organizations (nombre_mostrar, moneda, zona_horaria, terminologia),
      garantias (id, dias_validez, fecha_vencimiento)
    `)
    .eq("id", ordenId)
    .single()

  if (!orden) return null

  const garantia = orden.garantias?.[0] || null

  return {
    organizationId: orden.organization_id,
    organizationName: orden.organizations?.nombre_mostrar,
    moneda: orden.organizations?.moneda || "ARS",
    zonaHoraria: orden.organizations?.zona_horaria || "America/Argentina/Buenos_Aires",
    terminologia: resolveTerminologia((orden.organizations as any)?.terminologia ?? null),
    cliente: {
      id: orden.clientes.id,
      nombre: orden.clientes.nombre,
      email: orden.clientes.email,
      telefono: orden.clientes.telefono,
    },
    orden: {
      id: orden.id,
      numeroOrden: orden.numero_orden,
      dispositivo: orden.dispositivo,
      estado: orden.estado as any,
      presupuesto: orden.presupuesto,
      fechaCompletado: orden.fecha_completado,
      publicToken: orden.public_token,
    },
    ...(garantia && {
      garantia: {
        id: garantia.id,
        diasValidez: garantia.dias_validez,
        fechaVencimiento: garantia.fecha_vencimiento,
      },
    }),
  }
}

export * from "./types"
export * from "./whatsapp-templates"

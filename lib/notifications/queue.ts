import { sendNotificationDirect } from "./send-direct"

/**
 * Encolar / enviar una notificación.
 *
 * Actualmente ejecuta directamente vía `sendNotificationDirect` (fire-and-forget
 * desde las API routes). Se mantiene esta función como punto de entrada único
 * por si en el futuro se reintroduce una cola asíncrona.
 *
 * Devuelve qué pasó con cada canal (ver ResultadoNotificacion): los crons lo
 * usan para no dar por avisado a un cliente al que no le llegó nada.
 */
export async function queueNotification(params: {
  organizationId: string
  sucursalId?: string | null
  ordenId?: string
  garantiaId?: string
  clienteId: string
  tipo:
    | "CAMBIO_ESTADO"
    | "PRESUPUESTO_DEFINIDO"
    | "GARANTIA_CREADA"
    | "RECORDATORIO_RETIRO"
    | "REINGRESO_GARANTIA"
    | "GARANTIA_POR_VENCER"
  context: {
    organizationName: string
    organizationSlug?: string
    terminologia?: import("@/lib/terminologia").Terminologia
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
      /** Para GARANTIA_POR_VENCER: de qué es la garantía y cuánto le queda. */
      origen?: "REPARACION" | "VENTA"
      descripcion?: string | null
      numeroGarantia?: string | null
      diasRestantes?: number
    }
    pago?: {
      monto: number
      saldoPendiente?: number
      linkPago?: string
    }
    repuesto?: {
      nombre: string
    }
    demora?: {
      motivo: string
    }
    promocion?: {
      titulo: string
      descripcion: string
    }
  }
}) {
  return sendNotificationDirect(params as any)
}

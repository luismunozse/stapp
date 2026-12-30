/**
 * Definición centralizada de cron jobs.
 * Usado por: cron-panel.tsx (dashboard) y run-cron/route.ts (API).
 */
/**
 * Hora LOCAL de cada organización a la que salen los recordatorios de retiro.
 * El cron corre cada hora (UTC, como todos los cron de Vercel) y sólo procesa
 * las orgs cuya hora local coincide con este valor. Antes corría una única vez
 * a las 10:00 UTC para todas, lo que en UTC-6 (Costa Rica, Guatemala,
 * Nicaragua) caía 04:00 de la madrugada.
 */
export const HORA_RECORDATORIOS_LOCAL = 10

/**
 * Última hora local en la que una corrida todavía retoma lo que faltó. Toda
 * Argentina cae en la misma hora y una corrida de 60 s no alcanza: las corridas
 * siguientes (el cron es horario) siguen con lo pendiente, sin repetir lo ya
 * avisado, hasta esta hora. Después no, para no escribirle a nadie de noche.
 */
export const HORA_RECORDATORIOS_LOCAL_FIN = 20

/** true si a esa hora local le toca (o todavía puede retomar) el envío diario. */
export function enHorarioDeRecordatorios(horaLocal: number): boolean {
  return horaLocal >= HORA_RECORDATORIOS_LOCAL && horaLocal <= HORA_RECORDATORIOS_LOCAL_FIN
}

/** Hora local del taller desde la que se crean las órdenes de los mantenimientos programados. */
export const HORA_MANTENIMIENTOS_LOCAL = 8

/**
 * Presupuesto de trabajo de un cron de 60 s (maxDuration). Pasado este tiempo
 * la corrida corta sola y responde; lo que faltó lo retoma la siguiente.
 */
export const PRESUPUESTO_CRON_MS = 45_000

export interface CronJobDefinition {
  id: string
  name: string
  path: string
  schedule: string
  description: string
  /** A quién le escribe. El panel pide confirmación antes de correrla a mano. */
  leEscribeA?: string
  /** Borra datos: corre sola en su horario y el panel no ofrece el botón. */
  soloAutomatica?: boolean
}

export const CRON_JOBS: CronJobDefinition[] = [
  {
    id: "engagement",
    name: "Engagement",
    path: "/api/cron/engagement",
    schedule: "2:00 AM",
    description: "Calcula engagement score diario por taller",
  },
  {
    id: "feature-usage",
    name: "Uso de funciones",
    path: "/api/cron/feature-usage",
    schedule: "3:00 AM",
    description: "Calcula adopción de features por taller",
  },
  {
    id: "trial-management",
    name: "Trial Management",
    path: "/api/cron/trial-management",
    schedule: "8:00 AM",
    description: "Auto-extiende trials y envía emails",
    leEscribeA: "los talleres en prueba",
  },
  {
    id: "recordatorios",
    name: "Recordatorios",
    path: "/api/cron/recordatorios",
    schedule: "Desde las 10:00 AM (hora local de cada taller)",
    description: "Recuerda a clientes retirar equipos (hasta 3 veces por orden)",
    leEscribeA: "los clientes de los talleres, aunque allá no sea horario de avisos",
  },
  {
    id: "garantias-por-vencer",
    name: "Garantías por vencer",
    path: "/api/cron/garantias-por-vencer",
    schedule: "Desde las 10:00 AM (hora local de cada taller)",
    description: "Avisa al cliente antes de que venza su garantía (solo talleres con el aviso prendido)",
    leEscribeA: "los clientes de los talleres, aunque allá no sea horario de avisos",
  },
  {
    id: "mantenimientos",
    name: "Mantenimientos programados",
    path: "/api/cron/mantenimientos",
    schedule: "Desde las 8:00 AM (hora local de cada taller)",
    description: "Crea las órdenes de los mantenimientos que vencen",
    leEscribeA: "los administradores de los talleres con un mantenimiento vencido",
  },
  {
    id: "lifecycle-emails",
    name: "Lifecycle Emails",
    path: "/api/cron/lifecycle-emails",
    schedule: "11:00 AM",
    description: "Welcome, tips, trial expiring, win-back",
    leEscribeA: "los talleres",
  },
  {
    id: "subscription-sweep",
    name: "Subscription Sweep",
    path: "/api/cron/subscription-sweep",
    schedule: "6:00 AM",
    description: "Pasa a Free los pagos manuales y únicos vencidos, y marca PAST_DUE los débitos que fallaron",
  },
  {
    id: "whatsapp-health",
    name: "WhatsApp Health",
    path: "/api/cron/whatsapp-health",
    schedule: "Cada hora",
    description: "Refresca el estado real de las instancias y alerta si se caen",
  },
  {
    id: "avisos-push",
    name: "Avisos Push",
    path: "/api/cron/avisos-push",
    schedule: "Cada minuto",
    description: "Manda como push los avisos de la campanita que todavía no salieron",
  },
  {
    id: "catalogo-pii-purge",
    name: "Catálogo PII Purge",
    path: "/api/cron/catalogo-pii-purge",
    schedule: "4:00 AM",
    description: "Borra carritos abandonados y views viejos (Ley 25.326)",
    soloAutomatica: true,
  },
  {
    id: "account-deletion-purge",
    name: "Account Deletion Purge",
    path: "/api/cron/account-deletion-purge",
    schedule: "5:30 AM",
    description: "Borra talleres y anonimiza usuarios dados de baja hace más de 30 días (dry-run salvo ACCOUNT_DELETION_PURGE_ENABLED=true)",
    soloAutomatica: true,
  },
]

/** Paths válidos para el endpoint run-cron */
export const VALID_CRON_PATHS = new Set(CRON_JOBS.map((j) => j.path))

import type { TipoTurno } from "@/types"

/** Cómo se nombra cada tipo de turno en el detalle y en el asistente. */
export const TIPO_TURNO_LABELS: Record<TipoTurno, string> = {
  visita_diagnostico: "Visita de diagnóstico",
  reparacion_onsite: "Reparación en sitio",
  retiro: "Retiro de equipo",
  entrega: "Entrega de equipo",
  mantenimiento: "Mantenimiento",
}

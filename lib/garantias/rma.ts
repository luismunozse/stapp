/**
 * Reclamo al proveedor (RMA) por una pieza que falló en garantía (migración
 * 446). Sin dependencias de servidor: lo usan la API y la UI.
 *
 * Registra solo el resultado y el monto, en moneda local: no mueve stock ni la
 * cuenta del proveedor.
 */
export const ESTADOS_RMA = ["PENDIENTE", "ENVIADO", "REEMPLAZADO", "ACREDITADO", "RECHAZADO"] as const
export type EstadoRma = (typeof ESTADOS_RMA)[number]

export const ESTADO_RMA_INFO: Record<
  EstadoRma,
  { label: string; badge: "warningSoft" | "infoSoft" | "successSoft" | "destructiveSoft" }
> = {
  PENDIENTE: { label: "Por enviar", badge: "warningSoft" },
  ENVIADO: { label: "Enviado, sin respuesta", badge: "infoSoft" },
  REEMPLAZADO: { label: "Lo reemplazó", badge: "successSoft" },
  ACREDITADO: { label: "Lo acreditó", badge: "successSoft" },
  RECHAZADO: { label: "Lo rechazó", badge: "destructiveSoft" },
}

/** El proveedor respondió y se recuperó algo: el único caso con monto. */
export const recuperaMonto = (e: EstadoRma) => e === "REEMPLAZADO" || e === "ACREDITADO"
/** El proveedor ya respondió. */
export const rmaRespondido = (e: EstadoRma) => recuperaMonto(e) || e === "RECHAZADO"

export interface RmaApi {
  id: string
  proveedorId: string | null
  proveedor: string
  descripcion: string
  estado: EstadoRma
  montoReclamado: number | null
  montoRecuperado: number
  fechaEnvio: string | null
  fechaRespuesta: string | null
  notas: string | null
  creado: string
}

/** Una pieza que se le puede reclamar al proveedor, con lo que se sabe de ella. */
export interface SugerenciaRma {
  clave: string
  descripcion: string
  inventarioId: string | null
  serieId: string | null
  proveedorId: string | null
  /** Costo de la pieza, en moneda local. null si no se sabe. */
  costo: number | null
}

export interface RespuestaRma {
  reclamos: RmaApi[]
  sugerencias: SugerenciaRma[]
  proveedores: { id: string; nombre: string }[]
}

export interface FechasRma {
  fecha_envio: string | null
  fecha_respuesta: string | null
}

/** Las fechas que corresponden al estado: las que faltan se completan con hoy. */
export function fechasDeEstado(
  estado: EstadoRma,
  p: { envio?: string | null; respuesta?: string | null; hoy: string }
): FechasRma {
  if (estado === "PENDIENTE") return { fecha_envio: null, fecha_respuesta: null }
  const respuesta = rmaRespondido(estado) ? p.respuesta || p.hoy : null
  // Si se carga directo con la respuesta, el envío no puede quedar después.
  const envio = p.envio || (respuesta && respuesta < p.hoy ? respuesta : p.hoy)
  return { fecha_envio: envio, fecha_respuesta: respuesta }
}

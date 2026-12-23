/**
 * Cómo se resuelve un reclamo aceptado (migración 445). Sin dependencias de
 * servidor: lo usan la API y la UI.
 *
 *   REINGRESO  una orden de reparación sin cargo. Es lo único que admite una
 *              garantía de reparación.
 *   CAMBIO     se entrega otra unidad igual del stock (solo venta). No es una venta.
 *   REINTEGRO  se devuelve la plata de la unidad fallada, sin reponer stock (solo venta).
 */
export const TIPOS_RESOLUCION = ["REINGRESO", "CAMBIO", "REINTEGRO"] as const
export type TipoResolucion = (typeof TIPOS_RESOLUCION)[number]

export const METODOS_REINTEGRO = ["EFECTIVO", "TRANSFERENCIA", "TARJETA", "CUENTA_CORRIENTE", "OTRO"] as const
export type MetodoReintegro = (typeof METODOS_REINTEGRO)[number]

export const METODO_REINTEGRO_LABELS: Record<MetodoReintegro, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA: "Tarjeta",
  CUENTA_CORRIENTE: "Saldo a favor en cuenta corriente",
  OTRO: "Otro",
}

export const RESOLUCION_INFO: Record<TipoResolucion, { label: string; ayuda: string }> = {
  REINGRESO: { label: "Re-ingreso a reparación", ayuda: "Se abre una orden sin cargo para repararlo." },
  CAMBIO: { label: "Cambio por otro igual", ayuda: "Le entregás otra unidad del stock. La garantía sigue con el mismo vencimiento." },
  REINTEGRO: { label: "Reintegro", ayuda: "Le devolvés la plata de esa unidad. No vuelve al stock." },
}

export function esTipoResolucion(v: unknown): v is TipoResolucion {
  return typeof v === "string" && (TIPOS_RESOLUCION as readonly string[]).includes(v)
}

export interface SerieOpcion {
  id: string
  numero: string
}

/** Qué unidades de una línea vendida se pueden reclamar. */
export interface UnidadesGarantiaVenta {
  /** Las series que tiene el cliente. Vacío = la línea no lleva serie: se reclama por cantidad. */
  series: SerieOpcion[]
  /** Unidades vendidas y todavía no devueltas. */
  disponible: number
}

/** Respuesta de GET /api/garantias/reclamos/[id]/opciones. */
export interface OpcionesResolucion {
  unidad: { serieId: string | null; numeroSerie: string | null; cantidad: number }
  /** Para elegir la unidad si el reclamo se registró sin serie y la línea la lleva. */
  seriesVendidas: SerieOpcion[]
  /** Por qué no se puede cambiar ni reintegrar (venta anulada, unidad ya devuelta…). null = se puede. */
  bloqueo: string | null
  cambio: { disponible: number; llevaSerie: boolean; series: SerieOpcion[]; motivo: string | null }
  reintegro: { valor: number; aplicadoDeuda: number; reembolso: number; tieneCliente: boolean }
}

/** Texto para que el taller le mande al cliente cuando el reclamo se resuelve en el acto. */
export function mensajeResolucionCliente(p: {
  tipo: "CAMBIO" | "REINTEGRO"
  cliente: string | null
  negocio: string
  producto: string | null
  numeroSerie?: string | null
  /** "10/03/2027" */
  vence?: string | null
  /** Ya formateado, o null si no se le devolvió plata. */
  reembolso?: string | null
  metodo?: string | null
}): string {
  const nombre = p.cliente?.trim()
  const producto = p.producto?.trim() || "tu compra"
  const inicio = `Hola${nombre ? ` ${nombre}` : ""}, te escribimos${p.negocio ? ` de ${p.negocio}` : ""}: aceptamos tu reclamo de garantía por ${producto}.`
  if (p.tipo === "CAMBIO") {
    return (
      `${inicio} Te lo cambiamos por otro igual${p.numeroSerie ? ` (serie ${p.numeroSerie})` : ""}, sin cargo.` +
      (p.vence ? ` La garantía sigue vigente hasta el ${p.vence}.` : "")
    )
  }
  if (!p.reembolso) return `${inicio} Descontamos su valor de lo que tenías pendiente de pago.`
  return p.metodo === "CUENTA_CORRIENTE"
    ? `${inicio} Te quedan ${p.reembolso} como saldo a favor en tu cuenta.`
    : `${inicio} Te reintegramos ${p.reembolso}.`
}

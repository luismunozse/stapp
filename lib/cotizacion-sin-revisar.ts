import { articuloIndefinido, minusculaInicial } from "./terminologia"

/**
 * Presupuesto "sin revisar": el equipo (en un taller, el vehículo) nunca entró
 * al taller y el presupuesto se armó con lo que contó el cliente. El PDF, el
 * link público y la pantalla lo aclaran con el mismo texto, armado acá con la
 * terminología de la org para que diga "El vehículo", "La moto" o "El equipo".
 *
 * El dato vive en `cotizaciones.equipo_snapshot.sinRevisar` (JSON): no necesita
 * columna propia.
 */
export const TITULO_SIN_REVISAR = "Presupuesto sin revisar"

/** "El vehículo" / "La moto" / "El equipo", con mayúscula inicial. */
export function equipoConArticulo(equipo: string): string {
  const termino = equipo.trim() || "Equipo"
  const articulo = articuloIndefinido(termino) === "una" ? "La" : "El"
  return `${articulo} ${minusculaInicial(termino)}`
}

/** Etiqueta de la casilla del formulario. */
export function etiquetaCasillaSinRevisar(equipo: string): string {
  return `${equipoConArticulo(equipo)} no ingresó al taller`
}

/** Aclaración que ve el cliente. */
export function detalleSinRevisar(equipo: string): string {
  return `${equipoConArticulo(equipo)} no ingresó al taller. Los valores son estimativos y pueden cambiar cuando se revise.`
}

/**
 * Respuesta del cliente por WhatsApp a un presupuesto (webhook de Meta).
 * Funciones puras: decidir si un mensaje es un "sí" y de qué cliente viene.
 */

const AFIRMACION =
  "(?:si+|dale|ok|okay|okey|aprobado|aprobar|apruebo|acepto|aceptado|confirmo|confirmado|de acuerdo)"
const CORTESIA = "(?:gracias|muchas gracias|por favor|porfa|adelante)"

/**
 * El mensaje ENTERO tiene que ser una afirmación corta: arranca con una
 * afirmación y a lo sumo le siguen otras afirmaciones o una cortesía.
 * Anclada a propósito: antes alcanzaba con que el texto CONTUVIERA "si", y
 * "y si no lo arreglo cuánto sale?" aprobaba el presupuesto.
 */
const AFIRMACION_CORTA = new RegExp(`^${AFIRMACION}(?: (?:${AFIRMACION}|${CORTESIA})){0,3}$`)

/** minúsculas, sin acentos, y todo lo que no es letra (signos, emojis) como un espacio. */
function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]+/g, " ")
    .trim()
}

export function esAfirmacionCorta(texto: string | null | undefined): boolean {
  if (!texto) return false
  return AFIRMACION_CORTA.test(normalizar(texto))
}

/**
 * Últimos 10 dígitos: el número nacional (área + abonado) en Argentina. Meta
 * manda los móviles como 549 + 10 dígitos y el taller los guarda de mil formas
 * ("11 2345-6789", "+54 9 11 2345 6789"); comparar la cola de 10 dígitos de
 * los dos lados es lo que los empareja.
 */
export function ultimos10Digitos(telefono: string | null | undefined): string {
  return (telefono ?? "").replace(/\D/g, "").slice(-10)
}

/**
 * Patrón ILIKE para traer candidatos por los últimos 8 dígitos, tolerando
 * espacios y guiones intermedios. Es solo un prefiltro: el match real se hace
 * comparando `ultimos10Digitos` de cada candidato.
 */
export function patronCandidatosTelefono(ultimos10: string): string {
  return "%" + ultimos10.slice(-8).split("").join("%") + "%"
}

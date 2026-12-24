/**
 * Qué formularios tienen cambios sin guardar. Vive fuera de React para que lo consulten
 * tanto la guardia que escucha los enlaces como quien navega por código (la paleta).
 */
const sucios = new Set<symbol>()
let preguntar: (() => Promise<boolean>) | null = null
let saliendo = false
/** Dónde está la pantalla con cambios, para poder volver a ella si se toca Atrás. */
let lugar: { ruta: string; indice: number | undefined } | null = null

/** Posición en el historial, donde el navegador la informa. */
export function posicionEnHistorial(): number | undefined {
  return (window as { navigation?: { currentEntry?: { index: number } } }).navigation?.currentEntry?.index
}

export function marcarCambios(id: symbol, hayCambios: boolean) {
  if (hayCambios) {
    if (sucios.size === 0) lugar = { ruta: window.location.pathname, indice: posicionEnHistorial() }
    sucios.add(id)
    return
  }
  sucios.delete(id)
  if (sucios.size === 0) saliendo = false
}

export function lugarConCambios() {
  return hayCambiosSinGuardar() ? lugar : null
}

export function hayCambiosSinGuardar(): boolean {
  return sucios.size > 0 && !saliendo
}

/** La guardia registra cómo se pregunta (el diálogo necesita el contexto de React). */
export function registrarPregunta(fn: (() => Promise<boolean>) | null) {
  preguntar = fn
}

/** true = se puede salir: no hay nada sin guardar o la persona aceptó perderlo. */
export async function confirmarSalida(): Promise<boolean> {
  if (!hayCambiosSinGuardar() || !preguntar) return true
  const acepta = await preguntar()
  if (acepta) {
    // Que la salida ya aceptada no vuelva a preguntar (recarga, historial). Se rearma por si no se concretó.
    saliendo = true
    setTimeout(() => {
      saliendo = false
    }, 3000)
  }
  return acepta
}

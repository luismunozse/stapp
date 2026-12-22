/**
 * Toque corto que confirma un cobro o una venta. No hace nada donde no se puede
 * vibrar (computadora, iPhone, o la app de Android sin el permiso VIBRATE).
 */
export function vibrarConfirmacion() {
  try {
    navigator.vibrate?.(40)
  } catch {
    // bloqueado por el navegador: el aviso en pantalla alcanza
  }
}

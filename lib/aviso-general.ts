/**
 * Aviso general que el superadmin publica para todos los talleres
 * (tabla `maintenance_banner`).
 */
export interface AvisoGeneral {
  active: boolean | null
  message: string | null
  severity: string | null
}

/** Se muestra si está activo y dice algo, salvo uno informativo de "todo funciona". */
export function avisoGeneralVisible(aviso: AvisoGeneral | null | undefined): boolean {
  if (!aviso?.active || !aviso.message?.trim()) return false
  return !(aviso.severity === "INFO" && /operativ|normal|resuelto|solucionado/i.test(aviso.message))
}

/**
 * Durante un mantenimiento o un problema no se le pide a nadie que se suscriba.
 * Uno informativo (una novedad, la beta) convive con los avisos de plan: puede
 * quedar semanas activo.
 */
export function apagaAvisosDePlan(aviso: AvisoGeneral | null | undefined): boolean {
  return avisoGeneralVisible(aviso) && aviso?.severity !== "INFO"
}

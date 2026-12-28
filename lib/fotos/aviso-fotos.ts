/**
 * Aviso para quien cargó la orden, o null si se guardaron todas. `codigos`: de
 * qué órdenes son, cuando se cargaron varias juntas.
 */
export function avisoFotosNoGuardadas(cantidad: number | null | undefined, codigos: string[] = []): string | null {
  if (!cantidad) return null
  const de = codigos.length > 0 ? ` (${codigos.join(", ")})` : ""
  return cantidad === 1
    ? `Una foto de ingreso no se guardó${de}. Volvé a subirla desde la ficha.`
    : `${cantidad} fotos de ingreso no se guardaron${de}. Volvé a subirlas desde la ficha.`
}

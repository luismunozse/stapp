/**
 * Ayudas de la pantalla de catálogo de servicios: sugerir el código del
 * próximo servicio y mostrar la duración estimada en horas y minutos.
 */

const CODIGO_INICIAL = "SRV-001"

/**
 * Siguiente código según el patrón más usado del catálogo: toma el prefijo
 * más común entre los códigos que terminan en número (SRV-007 → "SRV-"),
 * suma uno al mayor y conserva el ancho con ceros (SRV-008). Sin códigos
 * numerados, propone SRV-001.
 */
export function siguienteCodigo(codigos: string[]): string {
  const porPrefijo = new Map<string, { cantidad: number; maximo: number; ancho: number }>()
  for (const codigo of codigos) {
    const m = /^(.*?)(\d+)$/.exec(codigo.trim())
    if (!m) continue
    const [, prefijo, digitos] = m
    const actual = porPrefijo.get(prefijo) ?? { cantidad: 0, maximo: 0, ancho: 0 }
    actual.cantidad++
    actual.maximo = Math.max(actual.maximo, Number(digitos))
    actual.ancho = Math.max(actual.ancho, digitos.length)
    porPrefijo.set(prefijo, actual)
  }
  if (porPrefijo.size === 0) return CODIGO_INICIAL

  const [prefijo, { maximo, ancho }] = [...porPrefijo.entries()].sort(
    (a, b) => b[1].cantidad - a[1].cantidad || b[1].maximo - a[1].maximo
  )[0]
  const ocupados = new Set(codigos.map((c) => c.trim().toLowerCase()))
  let n = maximo + 1
  let candidato = `${prefijo}${String(n).padStart(ancho, "0")}`
  // Por si el número siguiente ya existe con otro ancho (SRV-8 y SRV-008).
  while (ocupados.has(candidato.toLowerCase())) candidato = `${prefijo}${String(++n).padStart(ancho, "0")}`
  return candidato
}

/** 45 → "45 min", 60 → "1 h", 90 → "1 h 30 min". */
export function formatearDuracion(minutos: number): string {
  const h = Math.floor(minutos / 60)
  const m = minutos % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** `cantidad` códigos consecutivos que no chocan con los existentes ni entre sí. */
export function siguientesCodigos(existentes: string[], cantidad: number): string[] {
  const usados = [...existentes]
  const nuevos: string[] = []
  for (let i = 0; i < cantidad; i++) {
    const codigo = siguienteCodigo(usados)
    nuevos.push(codigo)
    usados.push(codigo)
  }
  return nuevos
}

/**
 * Cobertura de una garantía (qué cubre y qué no) y causa de un reclamo
 * (migración 444). Sin dependencias de servidor: lo usan la API, los PDF y las
 * pantallas.
 *
 *   - alcance: REPUESTO | MANO_OBRA | AMBOS (NULL = sin especificar). NINGUNA
 *     solo existe en el presupuesto y significa "no se crea garantía".
 *   - exclusiones: catálogo fijo. El mismo arreglo está en los CHECK de la 444:
 *     un código nuevo se agrega en los dos lados.
 *   - avisos: "esto no lo cubre" al decidir un reclamo. Informan, no bloquean.
 */
import { ALCANCE_GARANTIA_LABELS } from "./condiciones"

export const EXCLUSIONES_GARANTIA = ["GOLPE", "HUMEDAD", "APERTURA_TERCEROS", "MAL_USO_ELECTRICO"] as const
export type ExclusionGarantia = (typeof EXCLUSIONES_GARANTIA)[number]

export const EXCLUSION_LABELS: Record<ExclusionGarantia, string> = {
  GOLPE: "Golpes o caídas",
  HUMEDAD: "Humedad o líquidos",
  APERTURA_TERCEROS: "Equipo abierto o reparado por terceros",
  MAL_USO_ELECTRICO: "Sobretensión o cargador no original",
}

export const ALCANCES_CUBIERTOS = ["REPUESTO", "MANO_OBRA", "AMBOS"] as const
export type AlcanceCubierto = (typeof ALCANCES_CUBIERTOS)[number]

export const CAUSAS_RECLAMO = ["MISMA_FALLA", "FALLA_REPUESTO", "FALLA_NUEVA", "MAL_USO", "OTRA"] as const
export type CausaReclamo = (typeof CAUSAS_RECLAMO)[number]

export const CAUSA_RECLAMO_INFO: Record<CausaReclamo, { label: string; ayuda: string }> = {
  MISMA_FALLA: { label: "Volvió la misma falla", ayuda: "El problema que se reparó volvió a aparecer." },
  FALLA_REPUESTO: { label: "Falló el repuesto", ayuda: "La pieza que se colocó o se vendió dejó de funcionar." },
  FALLA_NUEVA: { label: "Falla nueva", ayuda: "Es un problema distinto del que se reparó." },
  MAL_USO: { label: "Mal uso", ayuda: "Golpe, humedad, sobretensión u otro daño por el uso." },
  OTRA: { label: "Otra", ayuda: "Ninguna de las anteriores: contalo en la descripción." },
}

export function esAlcanceCubierto(v: unknown): v is AlcanceCubierto {
  return typeof v === "string" && (ALCANCES_CUBIERTOS as readonly string[]).includes(v)
}

export function esCausaReclamo(v: unknown): v is CausaReclamo {
  return typeof v === "string" && (CAUSAS_RECLAMO as readonly string[]).includes(v)
}

function esExclusion(v: unknown): v is ExclusionGarantia {
  return typeof v === "string" && (EXCLUSIONES_GARANTIA as readonly string[]).includes(v)
}

/** Exclusiones que llegan por API → lista limpia en el orden del catálogo, o error. */
export function normalizarExclusiones(
  v: unknown
): { ok: true; valor: ExclusionGarantia[] } | { ok: false; error: string } {
  if (v === null || v === undefined) return { ok: true, valor: [] }
  if (!Array.isArray(v) || !v.every(esExclusion)) {
    return { ok: false, error: "Hay una exclusión de garantía que no existe" }
  }
  return { ok: true, valor: EXCLUSIONES_GARANTIA.filter((e) => v.includes(e)) }
}

/** Exclusiones guardadas (pueden traer basura) → solo las del catálogo. */
export function exclusionesConocidas(v: readonly unknown[] | null | undefined): ExclusionGarantia[] {
  return EXCLUSIONES_GARANTIA.filter((e) => (v ?? []).includes(e))
}

export interface AvisoCobertura {
  texto: string
  tono: "advertencia" | "info"
}

/** Avisos "esto no lo cubre" para quien decide. Sin causa (reclamo viejo) no hay avisos. */
export function avisosCobertura(p: { causa: CausaReclamo | null; alcance: AlcanceCubierto | null }): AvisoCobertura[] {
  switch (p.causa) {
    case "MAL_USO":
      return [{ texto: "La causa indicada es mal uso", tono: "advertencia" }]
    case "FALLA_NUEVA":
      return [{ texto: "Es una falla nueva, distinta de la reparada", tono: "advertencia" }]
    case "FALLA_REPUESTO":
      return p.alcance === "MANO_OBRA" ? [{ texto: "La garantía cubre solo mano de obra", tono: "advertencia" }] : []
    case "MISMA_FALLA":
      return p.alcance === "REPUESTO" ? [{ texto: "La garantía cubre solo el repuesto", tono: "info" }] : []
    default:
      return []
  }
}

/**
 * Antes de la 444 la entrega anteponía "Alcance: X." a las notas, y la 444
 * pasó ese alcance a la columna. Si la garantía ya tiene alcance, ese prefijo
 * repetiría lo que dice "Cubre": se saca para mostrar o imprimir.
 */
export function notasSinAlcanceViejo(notas: string | null | undefined, alcance: string | null | undefined): string | null {
  const texto = notas?.trim() || ""
  if (!esAlcanceCubierto(alcance)) return texto || null
  return texto.replace(/^alcance\s*:\s*[^.]*\.\s*/i, "").trim() || null
}

/** "Cubre: …" / "No cubre: …" para el comprobante y el certificado. null si no hay nada que decir. */
export function textoCobertura(p: { alcance: string | null; exclusiones: readonly string[] }): string | null {
  const lineas: string[] = []
  if (esAlcanceCubierto(p.alcance)) lineas.push(`Cubre: ${ALCANCE_GARANTIA_LABELS[p.alcance]}.`)
  const excl = exclusionesConocidas(p.exclusiones)
  if (excl.length > 0) lineas.push(`No cubre: ${excl.map((e) => EXCLUSION_LABELS[e]).join(", ")}.`)
  return lineas.length > 0 ? lineas.join("\n") : null
}

import { configDeTipo } from "./rubros/config-tipo"
import { articuloIndefinido, minusculaInicial, TERMINOS } from "./terminologia"

const SERIE_POR_DEFECTO = TERMINOS.find((t) => t.key === "serie")?.default

/**
 * La palabra del negocio para lo que repara ("vehículo", "pieza", "equipo") en
 * las formas que usan los textos, con el artículo que le corresponde. Los
 * negocios de rubro genérico la escriben ellos, así que el género se deduce.
 */
export interface TextosEquipo {
  /** "vehículo" */
  equipo: string
  /** "vehículos" */
  equipos: string
  /** "Vehículo", para títulos y columnas. */
  Equipo: string
  Equipos: string
  /** "el vehículo" / "la pieza" */
  el: string
  /** "del vehículo" / "de la pieza" */
  del: string
  /** "al vehículo" / "a la pieza" */
  al: string
  /** "un vehículo" / "una pieza" */
  un: string
  /** "los vehículos" / "las piezas" */
  los: string
  /** Elige la forma según el género: g("Otro", "Otra"). */
  g: (masculino: string, femenino: string) => string
}

export function textosEquipo(term: (key: string) => string): TextosEquipo {
  const Equipo = term("equipo").trim() || "Equipo"
  const Equipos = term("equipoPlural").trim() || "Equipos"
  const equipo = minusculaInicial(Equipo)
  const equipos = minusculaInicial(Equipos)
  const femenino = articuloIndefinido(Equipo) === "una"
  const g = (m: string, f: string) => (femenino ? f : m)

  return {
    equipo,
    equipos,
    Equipo,
    Equipos,
    el: `${g("el", "la")} ${equipo}`,
    del: `${g("del", "de la")} ${equipo}`,
    al: `${g("al", "a la")} ${equipo}`,
    un: `${g("un", "una")} ${equipo}`,
    los: `${g("los", "las")} ${equipos}`,
    g,
  }
}

/**
 * Nombre corto del identificador para las etiquetas térmicas, donde cada línea
 * se corta al ancho del papel: "IMEI", "Patente", "N° cuadro" o "S/N".
 */
export function etiquetaIdentificadorCorta(codigoTipo: string | null | undefined, serie: string): string {
  const delTipo = codigoTipo ? configDeTipo(codigoTipo, []).campos?.imei?.label : undefined
  if (delTipo?.trim().toUpperCase() === "IMEI") return "IMEI"
  const propia = serie.trim()
  if (!propia || propia === SERIE_POR_DEFECTO) return "S/N"
  return propia.split("/")[0].trim().replace(/^n[úu]mero de /i, "N° ")
}

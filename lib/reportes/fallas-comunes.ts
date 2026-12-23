import type { TipoDispositivoConfig } from "@/types"
import { RUBROS } from "@/lib/rubros"
import { configDeTipo } from "@/lib/rubros/config-tipo"

/**
 * Agrupa las órdenes por falla a partir del texto libre de la recepción.
 *
 * Los patrones de electrónica agrupan muchas formas de decir lo mismo, pero en
 * un auto "no carga la batería" no es el pin de carga: los tipos de un rubro
 * propio se leen con las fallas que el negocio tiene configuradas. En el resto
 * los patrones van primero y las configuradas cubren lo que no reconocen.
 */

interface OrdenConFalla {
  problema_reportado?: string | null
  diagnostico?: string | null
  tipo_dispositivo?: string | null
}

interface TipoConFallas {
  codigo: string
  config?: TipoDispositivoConfig | null
}

/** Más filas que estas no se leen en el gráfico. */
export const MAX_FALLAS = 15

const PATRONES: Record<string, RegExp> = {
  "Pantalla rota": /pantalla\s*(rota|rajada|quebrada|fisurada|estrellada)/i,
  "No enciende": /no\s*(enciende|prende|arranca|inicia)/i,
  "Batería": /bater[ií]a\s*(hinchada|descarga|no\s*carga|dura\s*poco|degradada)/i,
  "No carga": /(no\s*carga|puerto\s*de\s*carga|pin\s*de\s*carga|flex\s*de\s*carga)/i,
  "Pantalla con fallas": /pantalla\s*(parpadea|manchas|lineas|pixeles|fantasma|negra)/i,
  "Mojado / Humedad": /(mojado|mojó|humedad|agua|líquido|se\s*cayó\s*al\s*agua)/i,
  "Software": /(software|sistema|virus|lento|reinicia|cuelga|traba)/i,
  "Botones": /(bot[oó]n|botones)\s*(no\s*funciona|roto|trabado|hundido)/i,
  "Cámara": /c[aá]mara\s*(no\s*funciona|borrosa|rota|empañada)/i,
  "Audio": /(altavoz|parlante|auricular|micr[oó]fono|no\s*se\s*escucha|sin\s*sonido)/i,
}

/** El único patrón que vale para cualquier cosa que se repare. */
const PATRON_GENERAL = "No enciende"

const RUBROS_CON_PATRONES = new Set(["electronica", "generico"])

/** Códigos de tipo de los rubros a los que los patrones de electrónica no aplican. */
const TIPOS_SIN_PATRONES = new Set(
  RUBROS.filter((r) => !RUBROS_CON_PATRONES.has(r.id)).flatMap((r) => r.tipos.map((t) => t.codigo))
)

/** Palabras que no distinguen una falla de otra. */
const VACIAS = new Set([
  "a", "al", "con", "de", "del", "e", "el", "en", "es", "esta", "hace", "la", "las", "le", "lo", "los",
  "mas", "me", "muy", "por", "que", "se", "su", "tiene", "un", "una", "y", "o",
])

/** Distintas formas de escribir lo mismo, ya sin tildes ni plural. */
const SINONIMOS: Record<string, string> = {
  prende: "enciende",
  perdida: "pierde",
  perdio: "pierde",
  reemplazo: "cambio",
  servicio: "service",
}

function palabras(texto: string): string[] {
  const crudas = texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    // "hacen" -> "hace", "frenos" -> "freno".
    .map((p) => (p.length > 3 ? p.replace(/[sn]$/, "") : p))
    .filter((p) => !VACIAS.has(p))
    .map((p) => SINONIMOS[p] ?? p)

  // "no" va pegado a lo que niega: sin eso "no arranca" coincidiría con
  // "arranca bien, no frena".
  const salida: string[] = []
  for (let i = 0; i < crudas.length; i++) {
    if (crudas[i] === "no" && crudas[i + 1]) salida.push(`no ${crudas[++i]}`)
    else salida.push(crudas[i])
  }
  return salida
}

/**
 * Formas de una falla configurada. "Cadena floja o gastada" vale por "Cadena
 * floja" y por "Cadena gastada"; lo que va entre paréntesis es una aclaración.
 */
function alternativas(falla: string): string[][] {
  const base = falla.replace(/\([^)]*\)/g, " ")
  const partida = base.match(/^(.*?)(\S+)\s*(?:\/|\s+o\s+)\s*(\S+)(.*)$/i)
  const textos = partida
    ? [`${partida[1]}${partida[2]}${partida[4]}`, `${partida[1]}${partida[3]}${partida[4]}`]
    : [base]
  return textos.map(palabras).filter((a) => a.length > 0)
}

interface FallaBuscable {
  nombre: string
  alternativas: string[][]
}

export function contarFallas(
  ordenes: OrdenConFalla[],
  tipos: TipoConFallas[]
): Array<{ falla: string; cantidad: number }> {
  const conteo = new Map<string, number>()
  const porTipo = new Map<string, FallaBuscable[]>()

  const fallasDe = (codigo: string): FallaBuscable[] => {
    let fallas = porTipo.get(codigo)
    if (!fallas) {
      fallas = (configDeTipo(codigo, tipos).problemasComunes ?? []).map((nombre) => ({
        nombre,
        alternativas: alternativas(nombre),
      }))
      porTipo.set(codigo, fallas)
    }
    return fallas
  }

  for (const orden of ordenes) {
    const codigo = orden.tipo_dispositivo ?? ""
    const texto = `${orden.problema_reportado || ""} ${orden.diagnostico || ""}`.toLowerCase()
    const porPatron = (nombres: string[]) => nombres.filter((nombre) => PATRONES[nombre].test(texto))
    const configuradas = () => {
      // Cada frase por separado: en un texto largo las palabras de una falla
      // aparecen sueltas sin tener que ver entre sí.
      const frases = `${orden.problema_reportado || ""}\n${orden.diagnostico || ""}`
        .split(/[.,;\n]+/)
        .map((f) => new Set(palabras(f)))
      return fallasDe(codigo)
        .filter((f) => f.alternativas.some((alt) => frases.some((frase) => alt.every((p) => frase.has(p)))))
        .map((f) => f.nombre)
    }

    const [primero, despues] = TIPOS_SIN_PATRONES.has(codigo)
      ? [configuradas, () => porPatron([PATRON_GENERAL])]
      : [() => porPatron(Object.keys(PATRONES)), configuradas]
    let encontradas = primero()
    if (encontradas.length === 0) encontradas = despues()

    for (const nombre of new Set(encontradas)) conteo.set(nombre, (conteo.get(nombre) ?? 0) + 1)
  }

  return [...conteo]
    .map(([falla, cantidad]) => ({ falla, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad)
    .slice(0, MAX_FALLAS)
}

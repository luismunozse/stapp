/**
 * Cuándo los ítems obligatorios del checklist de recepción dejan de bloquear
 * la creación de la orden.
 *
 * La plantilla de recepción de computadoras es una sola para notebook y PC:
 * pide pantalla, batería, bisagras, touchpad, cargador... Para una PC de
 * escritorio casi nada de eso aplica, así que el checklist pasa a opcional:
 * se puede completar igual, pero no frena el alta.
 */

const ESCRITORIO = /escritorio|desktop/i

export function esPcDeEscritorio({
  tipoNombre,
  tipoPc,
}: {
  /** Nombre del tipo de equipo (una org puede tener un tipo propio "PC de escritorio"). */
  tipoNombre?: string | null
  /** Valor del campo extra "Tipo de PC" del tipo Computadora (Notebook / Desktop / All-in-One). */
  tipoPc?: unknown
}): boolean {
  if (tipoNombre && ESCRITORIO.test(tipoNombre)) return true
  return typeof tipoPc === "string" && ESCRITORIO.test(tipoPc)
}

/**
 * De dónde sale la plantilla que se usa para un tipo de equipo: la suya, la
 * general del negocio, o la de otro tipo (cuando no hay ninguna de las dos).
 */
export type AlcancePlantilla = "propia" | "general" | "prestada"

interface TipoRecibido {
  nombre?: string | null
  codigo?: string | null
}

const CELULAR_TABLET_O_COMPUTADORA =
  /\b(celular(es)?|telefonos?|smartphones?|iphones?|tablets?|ipads?|computador(a|as|es)?|pcs?|notebooks?|netbooks?|laptops?|macbooks?|imacs?|all in one)\b/

export function esCelularTabletOComputadora({ nombre, codigo }: TipoRecibido): boolean {
  const texto = `${nombre ?? ""} ${codigo ?? ""}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
  return CELULAR_TABLET_O_COMPUTADORA.test(texto)
}

/**
 * Las preguntas obligatorias con las que nacían los talleres de electrónica en
 * su plantilla general. Están pensadas para un celular; las que agregó el
 * negocio por su cuenta no entran acá y frenan en cualquier tipo.
 */
const PREGUNTAS_DE_FABRICA = new Set(["Pantalla en buen estado", "Carcasa sin daños", "Botones funcionan"])

export function esPreguntaDeFabrica(label: string): boolean {
  return PREGUNTAS_DE_FABRICA.has(label.trim())
}

/**
 * Si una pregunta obligatoria frena la orden para el tipo que se recibe. Un
 * taller de electrónica también recibe pulidoras o amplificadores: ahí no hay
 * pantalla ni carcasa que revisar, y tampoco aplica el checklist de otro tipo.
 */
export function preguntaFrena(
  pregunta: { label: string; requerido: boolean },
  { rubro, alcance, tipo }: { rubro: string | null | undefined; alcance: AlcancePlantilla; tipo: TipoRecibido | null },
): boolean {
  if (!pregunta.requerido) return false
  if (alcance === "propia" || rubro !== "electronica" || !tipo) return true
  if (esCelularTabletOComputadora(tipo)) return true
  return alcance === "general" && !esPreguntaDeFabrica(pregunta.label)
}

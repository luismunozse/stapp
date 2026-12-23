export const MENSAJE_SIN_CONEXION = "No pudimos conectarnos. Revisá tu conexión y probá de nuevo."

/** Pedido que no se cumplió. `message` ya es apto para mostrar; `status` es 0 si no llegó al servidor. */
export class ErrorDeApi extends Error {
  readonly status: number
  readonly datos: Record<string, unknown>

  constructor(mensaje: string, status: number, datos: Record<string, unknown> = {}) {
    super(mensaje)
    this.name = "ErrorDeApi"
    this.status = status
    this.datos = datos
  }
}

/**
 * `fetch` que falla cuando la acción no se hizo. El de siempre solo falla si se corta la
 * red: un 403 o un 500 vuelven como una respuesta más, y la pantalla seguía como si nada.
 * El mensaje es el que mandó el servidor o, si no mandó ninguno, `porDefecto`.
 */
export async function pedirApi(url: string, init: RequestInit | undefined, porDefecto: string): Promise<Response> {
  let res: Response
  try {
    res = await (init ? fetch(url, init) : fetch(url))
  } catch {
    throw new ErrorDeApi(MENSAJE_SIN_CONEXION, 0)
  }
  if (!res.ok) {
    const datos = await res.json().catch(() => null)
    const mensaje = typeof datos?.error === "string" && datos.error ? datos.error : porDefecto
    throw new ErrorDeApi(mensaje, res.status, datos && typeof datos === "object" ? datos : {})
  }
  return res
}

/** Texto para mostrar de un error atrapado: el de `pedirApi` o, si es otro, `porDefecto`. */
export function mensajeDeError(err: unknown, porDefecto: string): string {
  return err instanceof ErrorDeApi ? err.message : porDefecto
}

/**
 * Fetcher de SWR que trata un 4xx/5xx como error. Sin esto el cuerpo `{ error }` se tomaba
 * por los datos: la lista salía vacía ("No hay clientes") o rompía la pantalla.
 */
export async function leerApi(url: string): Promise<any> {
  const res = await pedirApi(url, undefined, "No pudimos cargar los datos.")
  return res.json()
}

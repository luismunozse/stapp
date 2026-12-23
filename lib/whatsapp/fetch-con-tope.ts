/**
 * fetch a los proveedores de WhatsApp (Evolution y Meta) con tiempo máximo. Sin
 * tope, un servidor colgado se comía toda la función: el resto de los avisos de
 * un cron, o el envío que corre después de responder, se perdía sin registro.
 */
export const TOPE_WHATSAPP_MS = 15_000

export async function fetchConTope(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(TOPE_WHATSAPP_MS) })
  } catch (err) {
    if (err instanceof Error && err.name === "TimeoutError") {
      throw new Error("El servidor de WhatsApp no respondió a tiempo")
    }
    throw err
  }
}

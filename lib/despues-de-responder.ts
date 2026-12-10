import { after } from "next/server"

/**
 * Mantiene viva la función serverless hasta que termine una tarea que se
 * disparó sin `await` (avisos al cliente, mails internos).
 *
 * En Vercel, una promesa suelta puede quedar cortada apenas sale la respuesta:
 * el aviso no llega y no queda ni el log. `after()` de next/server le pasa la
 * promesa al `waitUntil` de la plataforma, sin demorar la respuesta.
 *
 * Recibe la promesa YA iniciada (con su `.catch`): fuera de un request (crons
 * que llaman a libs, scripts, tests) `after()` tira y no hace falta: la tarea
 * sigue corriendo igual que antes.
 */
export function despuesDeResponder(tarea: Promise<unknown>): void {
  try {
    after(tarea)
  } catch {
    // Sin request scope no hay a quién pedirle que espere.
  }
}

import { vi } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

type Fila = Record<string, unknown>

/**
 * Base en memoria para el respaldo: entiende eq, in, not-null, order y range, y
 * devuelve solo las columnas pedidas. Como PostgREST, nunca más de 1000 filas.
 */
export function baseSimulada(tablas: Record<string, Fila[]>, errores: Record<string, string> = {}) {
  const pedidos: Array<{ tabla: string; select: string; in?: { columna: string; ids: string[] } }> = []
  vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
    let filas = [...(tablas[tabla] ?? [])]
    let columnas = "*"
    let desde = 0
    let hasta = 999
    const pedido: (typeof pedidos)[number] = { tabla, select: "*" }
    const q: any = {
      select: (s: string) => ((columnas = s), (pedido.select = s), q),
      eq: (c: string, v: unknown) => ((filas = filas.filter((f) => f[c] === v)), q),
      in: (c: string, ids: string[]) => {
        pedido.in = { columna: c, ids }
        filas = filas.filter((f) => ids.includes(String(f[c])))
        return q
      },
      not: (c: string) => ((filas = filas.filter((f) => f[c] !== null && f[c] !== undefined)), q),
      order: () => q,
      range: (a: number, b: number) => ((desde = a), (hasta = b), q),
      then: (ok: any, mal: any) => {
        pedidos.push(pedido)
        if (errores[tabla]) return Promise.resolve({ data: null, error: { message: errores[tabla] } }).then(ok, mal)
        const nombres = columnas === "*" ? null : columnas.split(",").map((c) => c.trim())
        const data = filas
          .slice(desde, Math.min(hasta + 1, desde + 1000))
          .map((f) => (nombres ? Object.fromEntries(nombres.map((n) => [n, f[n] ?? null])) : f))
        return Promise.resolve({ data, error: null }).then(ok, mal)
      },
    }
    return q
  }) as never)
  return { pedidos }
}

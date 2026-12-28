import { vi } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

type Fila = Record<string, any>

/**
 * Una organización con su fila de `subscriptions` (única: el upsert la pisa, como el
 * UNIQUE de la base) y sus pagos, para probar una secuencia de avisos de cobro. `plans`
 * y `organizations` responden siempre la misma fila. Un filtro que no está acá falla.
 */
export function montarSuscripcion(inicial: Fila | null, pagosIniciales: Fila[] = []) {
  const tablas: Record<string, Fila[]> = {
    subscriptions: inicial ? [{ id: "s1", organization_id: "o1", ...inicial }] : [],
    subscription_payments: [...pagosIniciales],
    organizations: [{ id: "o1", activo: true, deleted_at: null }],
    plans: [{ id: "plan1", slug: "profesional", tipo: "PREMIUM", activo: true }],
  }
  /** Orden de las escrituras, para comprobar qué pasó antes que qué. */
  const pasos: string[] = []

  vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
    const filas = tablas[tabla]
    if (!filas) throw new Error(`suscripcion-memoria: tabla ${tabla} sin preparar`)
    const filtros: Array<(f: Fila) => boolean> = []
    let accion: { tipo: string; carga?: Fila } = { tipo: "select" }

    const ejecutar = (): Fila[] => {
      const alcanzadas = filas.filter((f) => filtros.every((ok) => ok(f)))
      const { tipo, carga } = accion
      if (tipo === "select") return alcanzadas
      pasos.push(`${tipo} ${tabla}`)
      if (tipo === "update") alcanzadas.forEach((f) => Object.assign(f, carga))
      if (tipo === "delete") alcanzadas.forEach((f) => filas.splice(filas.indexOf(f), 1))
      if (tipo === "insert") {
        const nueva = { id: `${tabla}-${filas.length + 1}`, ...carga }
        filas.push(nueva)
        return [nueva]
      }
      if (tipo === "upsert") {
        const actual = filas.find((f) => f.organization_id === carga!.organization_id)
        if (actual) return [Object.assign(actual, carga)]
        filas.push({ id: "s1", ...carga })
      }
      return alcanzadas
    }

    const cadena: any = {}
    for (const tipo of ["insert", "update", "upsert", "delete"]) {
      cadena[tipo] = (carga?: Fila) => ((accion = { tipo, carga }), cadena)
    }
    for (const metodo of ["select", "order", "limit", "or"]) cadena[metodo] = () => cadena
    const filtro = (ok: (f: Fila, valor: any, col: string) => boolean) => (col: string, valor: any) => {
      filtros.push((f) => ok(f, valor, col))
      return cadena
    }
    cadena.eq = filtro((f, v, c) => f[c] === v)
    cadena.neq = filtro((f, v, c) => f[c] !== v)
    cadena.in = filtro((f, v, c) => v.includes(f[c]))
    cadena.gt = filtro((f, v, c) => f[c] > v)
    cadena.lte = filtro((f, v, c) => f[c] <= v)
    const una = async () => {
      const fila = ejecutar()[0]
      return { data: fila ? { ...fila } : null, error: null }
    }
    cadena.maybeSingle = una
    cadena.single = una
    cadena.then = (ok: any, mal?: any) =>
      Promise.resolve({ data: ejecutar().map((f) => ({ ...f })), error: null }).then(ok, mal)
    return cadena
  }) as any)

  return {
    pasos,
    sub: () => tablas.subscriptions[0],
    pagos: () => tablas.subscription_payments,
  }
}

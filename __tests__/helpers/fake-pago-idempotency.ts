/**
 * Tabla `pago_idempotency` en memoria para los tests de lib/idempotencia-alta.ts.
 * Respeta lo único que importa de la real: la clave primaria
 * (organization_id, idempotency_key), que hace fallar el segundo INSERT con 23505.
 */
export interface FilaIdempotencia {
  organization_id: string
  idempotency_key: string
  response: unknown
  created_at: string
}

export function crearTablaIdempotencia(opciones: { errorAlInsertar?: { code: string; message: string } } = {}) {
  const filas = new Map<string, FilaIdempotencia>()
  const clave = (org: string, key: string) => `${org}|${key}`

  /** Lo que devuelve supabaseAdmin.from("pago_idempotency"). */
  function chain() {
    let op: "insert" | "update" | "delete" | "select" | null = null
    let payload: any = null
    const filtros: Record<string, string> = {}

    const ejecutar = () => {
      if (op === "insert") {
        if (opciones.errorAlInsertar) return { data: null, error: opciones.errorAlInsertar }
        const k = clave(payload.organization_id, payload.idempotency_key)
        if (filas.has(k)) return { data: null, error: { code: "23505", message: "duplicate key" } }
        filas.set(k, {
          organization_id: payload.organization_id,
          idempotency_key: payload.idempotency_key,
          response: null,
          created_at: new Date().toISOString(),
        })
        return { data: null, error: null }
      }
      const k = clave(filtros.organization_id, filtros.idempotency_key)
      if (op === "update") {
        const fila = filas.get(k)
        if (fila) filas.set(k, { ...fila, ...payload })
        return { data: null, error: null }
      }
      if (op === "delete") {
        filas.delete(k)
        return { data: null, error: null }
      }
      return { data: filas.get(k) ?? null, error: null }
    }

    const c: any = {
      insert(p: any) {
        op = "insert"
        payload = p
        return c
      },
      update(p: any) {
        op = "update"
        payload = p
        return c
      },
      delete() {
        op = "delete"
        return c
      },
      select() {
        if (!op) op = "select"
        return c
      },
      eq(col: string, val: string) {
        filtros[col] = val
        return c
      },
      maybeSingle() {
        return c
      },
      then(resolve: any, reject?: any) {
        return Promise.resolve(ejecutar()).then(resolve, reject)
      },
    }
    return c
  }

  return { filas, chain }
}

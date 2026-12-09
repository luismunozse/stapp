/**
 * An in-memory table that answers a Supabase query the way PostgREST would, so a
 * route that builds the wrong filter returns the wrong rows (a `createChainMock`
 * ignores every filter and so gives a false green on anything about scope).
 *
 * Honoured: select (column projection, `alias:col`, embeds kept by alias), eq, neq, in, is,
 * ilike, gt/gte/lt/lte, `not(col, "is", null)`, `or(...)` with nested and(...)/or(...) (each `.or()` call ANDs with the
 * others, like repeated `or` params), order, range, limit, single, maybeSingle.
 * Anything else throws instead of silently matching, so a new filter in a route cannot
 * slip through unverified. Like PostgREST, a `.single()` / `.maybeSingle()` over several rows is an
 * error, a logic-tree list is parsed with PostgREST's own rules (an unquoted value runs to the next
 * `,` or `)`, so a `)` inside one is a syntax error and a lone `(` is just a character), and a
 * filter, order or select on a column that none of the fixture rows has throws (it would otherwise
 * read as NULL for every row; an empty table cannot be judged).
 */
type Fila = Record<string, any>

/** Splits a select list on its top-level commas (not the ones inside parens or quotes). */
function partirNivel(texto: string): string[] {
  const partes: string[] = []
  let nivel = 0
  let comillas = false
  let actual = ""
  for (const c of texto) {
    if (c === '"') comillas = !comillas
    if (!comillas && c === "(") nivel++
    if (!comillas && c === ")") nivel--
    if (!comillas && nivel === 0 && c === ",") {
      partes.push(actual)
      actual = ""
    } else {
      actual += c
    }
  }
  if (actual !== "") partes.push(actual)
  return partes.map((p) => p.trim()).filter((p) => p !== "")
}

function comparar(a: unknown, b: unknown): number {
  const na = Number(a)
  const nb = Number(b)
  if (a !== null && b !== null && a !== "" && b !== "" && !Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return String(a).localeCompare(String(b))
}

function aRegex(patron: string): RegExp {
  const escapado = patron.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[%*]/g, ".*").replace(/_/g, ".")
  return new RegExp(`^${escapado}$`, "i")
}

type Nodo =
  | { tipo: "logica"; op: "and" | "or"; hijos: Nodo[] }
  | { tipo: "condicion"; col: string; op: string; valor: string }

/**
 * Parses the list inside `or=(...)` the way PostgREST does: items separated by `,`; an item is
 * `and(...)` / `or(...)` or `col.op.value`; a value is double-quoted (backslash escapes), an
 * `in.(a,b)` list, or unquoted, which runs up to the next `,` or `)`. Whatever does not fit is a
 * syntax error.
 */
function parsearLista(texto: string): Nodo[] {
  let i = 0
  const error = (que: string) => new Error(`postgrest-memoria: syntax error (${que}) at ${i} in "${texto}"`)

  function lista(dentroDeGrupo: boolean): Nodo[] {
    const nodos: Nodo[] = []
    for (;;) {
      nodos.push(item())
      if (texto[i] === ",") {
        i++
        continue
      }
      if (dentroDeGrupo && texto[i] === ")") {
        i++
        return nodos
      }
      if (!dentroDeGrupo && i === texto.length) return nodos
      throw error(dentroDeGrupo ? "expected , or )" : "expected , or the end")
    }
  }

  function item(): Nodo {
    const grupo = /^(and|or)\(/.exec(texto.slice(i))
    if (grupo) {
      i += grupo[0].length
      return { tipo: "logica", op: grupo[1] as "and" | "or", hijos: lista(true) }
    }
    const cabeza = /^([^.,()]+)\.([a-z]+)\./.exec(texto.slice(i))
    if (!cabeza) throw error("expected column.operator.value")
    i += cabeza[0].length
    const [, col, op] = cabeza
    let valor: string
    if (texto[i] === '"') {
      let j = i + 1
      valor = ""
      while (j < texto.length && texto[j] !== '"') {
        if (texto[j] === "\\") j++
        valor += texto[j] ?? ""
        j++
      }
      if (texto[j] !== '"') throw error("unterminated quoted value")
      i = j + 1
    } else if (op === "in") {
      if (texto[i] !== "(") throw error("expected ( after in.")
      const fin = texto.indexOf(")", i)
      if (fin < 0) throw error("unterminated in list")
      valor = texto.slice(i, fin + 1)
      i = fin + 1
    } else {
      let j = i
      while (j < texto.length && texto[j] !== "," && texto[j] !== ")") j++
      valor = texto.slice(i, j)
      i = j
    }
    return { tipo: "condicion", col, op, valor }
  }

  return lista(false)
}

function columnasDeLaLista(nodos: Nodo[]): string[] {
  return nodos.flatMap((n) => (n.tipo === "logica" ? columnasDeLaLista(n.hijos) : [n.col]))
}

function cumple(fila: Fila, nodo: Nodo): boolean {
  if (nodo.tipo === "logica") {
    return nodo.op === "and" ? nodo.hijos.every((h) => cumple(fila, h)) : nodo.hijos.some((h) => cumple(fila, h))
  }
  const { col, op, valor } = nodo
  const actual = fila[col]
  switch (op) {
    case "eq":
      return actual !== null && actual !== undefined && String(actual) === valor
    case "neq":
      return String(actual) !== valor
    case "is":
      return valor === "null" ? actual === null || actual === undefined : String(actual) === valor
    case "in":
      return partirNivel(valor.replace(/^\(|\)$/g, "")).includes(String(actual))
    case "ilike":
      return typeof actual === "string" && aRegex(valor).test(actual)
    case "gt":
      return comparar(actual, valor) > 0
    case "gte":
      return comparar(actual, valor) >= 0
    case "lt":
      return comparar(actual, valor) < 0
    case "lte":
      return comparar(actual, valor) <= 0
    default:
      throw new Error(`postgrest-memoria: operator "${op}" is not supported (in "${col}.${op}.${valor}")`)
  }
}

/** What `.or(lista)` means: at least one item of the list matches. */
export function cumpleOr(fila: Fila, lista: string): boolean {
  return parsearLista(lista).some((n) => cumple(fila, n))
}

/** `alias:col` → { alias, col }; a plain `col` is its own alias. */
function columnaConAlias(item: string): { alias: string; col: string } {
  const i = item.indexOf(":")
  return i < 0 ? { alias: item, col: item } : { alias: item.slice(0, i).trim(), col: item.slice(i + 1).trim() }
}

function proyectar(fila: Fila, columnas: string): Fila {
  if (columnas.trim() === "*" || columnas.trim() === "") return { ...fila }
  const salida: Fila = {}
  for (const item of partirNivel(columnas)) {
    if (item === "*") Object.assign(salida, fila)
    else if (item.includes("(")) {
      // supabase-js strips the whitespace of a select: `facturas (id)` is the embed `facturas`.
      const nombre = item.split("(")[0].split("!")[0].trim()
      const alias = nombre.includes(":") ? nombre.split(":")[0] : nombre
      if (alias in fila) salida[alias] = fila[alias]
    } else {
      const { alias, col } = columnaConAlias(item)
      if (col in fila) salida[alias] = fila[col]
    }
  }
  return salida
}

/**
 * `maxFilas` emulates PostgREST's `max_rows`: every read answers at most that many rows (after
 * `range`/`limit`), with no error, while `count` still reports the full total. Use it to prove a
 * route paginates or counts in SQL instead of trusting one read.
 */
export function tablaPostgrest(filas: Fila[], { maxFilas }: { maxFilas?: number } = {}) {
  const consultas: Array<{ columnas: string; or: string[] }> = []
  const conocidas = new Set(filas.flatMap((f) => Object.keys(f)))
  const exigir = (columna: string) => {
    if (filas.length > 0 && !conocidas.has(columna)) {
      throw new Error(`postgrest-memoria: column "${columna}" is not in the fixture rows (known: ${[...conocidas].join(", ")})`)
    }
  }
  return {
    consultas,
    select: (columnas = "*", opciones?: { count?: string }) => {
      for (const item of partirNivel(columnas)) if (item !== "*" && !item.includes("(")) exigir(columnaConAlias(item).col)
      const consulta = { columnas, or: [] as string[] }
      consultas.push(consulta)
      const predicados: Array<(f: Fila) => boolean> = []
      const orden: Array<{ col: string; asc: boolean }> = []
      let rango: [number, number] | null = null
      const q: any = {
        eq: (c: string, v: unknown) => (exigir(c), predicados.push((f) => f[c] === v), q),
        neq: (c: string, v: unknown) => (exigir(c), predicados.push((f) => f[c] !== v), q),
        in: (c: string, vs: unknown[]) => (exigir(c), predicados.push((f) => vs.includes(f[c])), q),
        is: (c: string, v: unknown) => (exigir(c), predicados.push((f) => (v === null ? f[c] == null : f[c] === v)), q),
        ilike: (c: string, p: string) => (exigir(c), predicados.push((f) => typeof f[c] === "string" && aRegex(p).test(f[c])), q),
        gt: (c: string, v: unknown) => (exigir(c), predicados.push((f) => comparar(f[c], v) > 0), q),
        gte: (c: string, v: unknown) => (exigir(c), predicados.push((f) => comparar(f[c], v) >= 0), q),
        lt: (c: string, v: unknown) => (exigir(c), predicados.push((f) => comparar(f[c], v) < 0), q),
        lte: (c: string, v: unknown) => (exigir(c), predicados.push((f) => comparar(f[c], v) <= 0), q),
        not: (c: string, op: string, v: unknown) => {
          // Only `.not(col, "is", null)` (IS NOT NULL); anything else must not pass unverified.
          if (op !== "is" || v !== null) throw new Error(`postgrest-memoria: not(${c}, ${op}, ${String(v)}) is not supported`)
          exigir(c)
          predicados.push((f) => f[c] != null)
          return q
        },
        or: (lista: string) => {
          const arbol = parsearLista(lista)
          columnasDeLaLista(arbol).forEach(exigir)
          consulta.or.push(lista)
          predicados.push((f) => arbol.some((n) => cumple(f, n)))
          return q
        },
        order: (col: string, o?: { ascending?: boolean }) => (exigir(col), orden.push({ col, asc: o?.ascending !== false }), q),
        range: (desde: number, hasta: number) => ((rango = [desde, hasta]), q),
        limit: (n: number) => ((rango = [0, n - 1]), q),
        abortSignal: () => q,
      }
      const resolver = () => {
        let rows = filas.filter((f) => predicados.every((p) => p(f)))
        for (const { col, asc } of [...orden].reverse()) {
          rows = [...rows].sort((a, b) => {
            const r = comparar(a[col], b[col])
            return asc ? r : -r
          })
        }
        const total = rows.length
        if (rango) rows = rows.slice(rango[0], rango[1] + 1)
        if (maxFilas !== undefined) rows = rows.slice(0, maxFilas)
        return { rows: rows.map((f) => proyectar(f, columnas)), total }
      }
      // PostgREST answers PGRST116 when .single() finds zero or several rows, and when
      // .maybeSingle() finds several.
      q.single = async () => {
        const { rows } = resolver()
        return rows.length === 1
          ? { data: rows[0], error: null }
          : { data: null, error: { code: "PGRST116", message: `${rows.length} rows, expected 1` } }
      }
      q.maybeSingle = async () => {
        const { rows } = resolver()
        if (rows.length > 1) return { data: null, error: { code: "PGRST116", message: `${rows.length} rows, expected at most 1` } }
        return { data: rows[0] ?? null, error: null }
      }
      q.then = (res: any, rej?: any) => {
        const { rows, total } = resolver()
        return Promise.resolve({ data: rows, error: null, ...(opciones?.count ? { count: total } : {}) }).then(res, rej)
      }
      return q
    },
  }
}

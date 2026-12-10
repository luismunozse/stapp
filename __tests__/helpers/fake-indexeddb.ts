/**
 * IndexedDB mínimo para los tests de la cola offline (lib/offline/db.ts y
 * public/sw.js). Implementa solo lo que esos dos archivos usan.
 *
 * Lo que importa que sea fiel: las transacciones se ejecutan de a una y en el
 * orden en que se abrieron, igual que IndexedDB serializa las readwrite sobre
 * un mismo store entre pestañas y service worker. De eso depende el candado de
 * la cola (claimPendingOperation / tomarItem).
 */

type Row = Record<string, any>

interface StoreState {
  rows: Map<number, Row>
  nextId: number
}

interface FakeRequest {
  result: any
  error: any
  onsuccess: ((event: any) => void) | null
  onerror: ((event: any) => void) | null
}

export interface FakeIndexedDB {
  open: (name: string, version?: number) => any
  /** Lee un store sin pasar por transacciones, para afirmar en los tests. */
  dump: (storeName: string) => Row[]
  /** Carga filas directo en un store. Devuelve los ids asignados. */
  seed: (storeName: string, rows: Row[]) => number[]
}

export function createFakeIndexedDB(storeNames: string[]): FakeIndexedDB {
  const stores = new Map<string, StoreState>()
  for (const name of storeNames) stores.set(name, { rows: new Map(), nextId: 1 })

  // Cadena única: cada transacción espera a que termine la anterior.
  let chain: Promise<void> = Promise.resolve()

  const clone = <T,>(value: T): T => (value === undefined ? value : structuredClone(value))

  function transaction(storeName: string) {
    const state = stores.get(storeName)
    if (!state) throw new Error(`store inexistente: ${storeName}`)
    const ops: Array<() => void> = []
    const tx: any = { oncomplete: null, onerror: null, error: null }

    const request = (run: () => any): FakeRequest => {
      const req: FakeRequest = { result: undefined, error: null, onsuccess: null, onerror: null }
      ops.push(() => {
        req.result = run()
        req.onsuccess?.({ target: req })
      })
      return req
    }

    tx.objectStore = () => ({
      add: (value: Row) =>
        request(() => {
          const id = state.nextId++
          state.rows.set(id, { ...clone(value), id })
          return id
        }),
      put: (value: Row) =>
        request(() => {
          state.rows.set(value.id, clone(value))
          return value.id
        }),
      get: (id: number) => request(() => clone(state.rows.get(id))),
      getAll: () => request(() => [...state.rows.values()].map((row) => clone(row))),
      delete: (id: number) =>
        request(() => {
          state.rows.delete(id)
          return undefined
        }),
      count: () => request(() => state.rows.size),
      clear: () =>
        request(() => {
          state.rows.clear()
          return undefined
        }),
    })

    chain = chain.then(async () => {
      // Los pedidos se encolan de forma síncrona después de abrir la transacción.
      await Promise.resolve()
      while (ops.length > 0) {
        const op = ops.shift()!
        op()
        await Promise.resolve()
      }
      tx.oncomplete?.({ target: tx })
    })

    return tx
  }

  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string) => {
      if (!stores.has(name)) stores.set(name, { rows: new Map(), nextId: 1 })
    },
    transaction: (storeName: string) => transaction(storeName),
    close: () => {},
  }

  return {
    open: () => {
      const req: any = { result: db, error: null, onsuccess: null, onerror: null, onupgradeneeded: null }
      queueMicrotask(() => req.onsuccess?.({ target: req }))
      return req
    },
    dump: (storeName) => [...(stores.get(storeName)?.rows.values() ?? [])].map((row) => clone(row)),
    seed: (storeName, rows) => {
      const state = stores.get(storeName)!
      return rows.map((row) => {
        const id = state.nextId++
        state.rows.set(id, { ...clone(row), id })
        return id
      })
    },
  }
}

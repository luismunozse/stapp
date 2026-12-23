// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs"
import { join, sep } from "node:path"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * Auditoría 2026-12-23: los POST a los webhooks del taller salían con un
 * setTimeout suelto. En Vercel la función se corta al responder y la entrega
 * quedaba PENDING para siempre, sin error ni reintento.
 */
const pendientes: Promise<unknown>[] = []
vi.mock("@/lib/despues-de-responder", () => ({
  despuesDeResponder: (tarea: Promise<unknown>) => void pendientes.push(tarea),
}))
vi.mock("@/lib/webhooks/destino-seguro", () => ({ validarDestinoWebhook: async () => ({ ok: true }) }))

const entregas: Record<string, unknown>[] = []
const WEBHOOK = { id: "w1", url: "https://hooks.example.com/x", secret: "s", headers: null, activo: true, deleted_at: null }

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: (tabla: string) => {
      const c: any = {}
      let id: string | null = null
      let cambios: Record<string, unknown> | null = null
      for (const m of ["select", "is", "contains"]) c[m] = () => c
      c.eq = (col: string, valor: string) => {
        if (col === "id") id = valor
        return c
      }
      c.insert = (filas: Record<string, unknown>[]) => {
        filas.forEach((f) => entregas.push({ id: `d${entregas.length + 1}`, ...f }))
        return c
      }
      c.update = (datos: Record<string, unknown>) => {
        cambios = datos
        return c
      }
      c.single = async () =>
        tabla === "webhook_deliveries"
          ? { data: { ...entregas.find((e) => e.id === id), attempts: 0, webhooks: WEBHOOK }, error: null }
          : { data: { consecutive_failures: 0 }, error: null }
      c.then = (ok: (v: unknown) => unknown) => {
        if (tabla === "webhook_deliveries" && cambios) Object.assign(entregas.find((e) => e.id === id)!, cambios)
        const data = tabla === "webhooks" ? [{ id: "w1" }, { id: "w2" }] : entregas.map((e) => ({ id: e.id }))
        return Promise.resolve({ data, error: null }).then(ok)
      }
      return c
    },
  },
}))

import { emitWebhookEvent } from "@/lib/webhooks/dispatcher"

describe("emitWebhookEvent", () => {
  beforeEach(() => {
    pendientes.length = 0
    entregas.length = 0
  })
  afterEach(() => vi.unstubAllGlobals())

  it("deja a la plataforma esperando las entregas, sin esperar al sistema externo", async () => {
    let responder!: () => void
    const externo = new Promise<void>((r) => (responder = r))
    vi.stubGlobal("fetch", vi.fn(async () => {
      await externo
      return new Response("ok", { status: 200 })
    }))

    await emitWebhookEvent("org-1", "venta.completada", { id: "v1" })

    // Resolvió con el externo todavía colgado, y la entrega quedó a cargo de after().
    expect(entregas.map((e) => e.status)).toEqual(["PENDING", "PENDING"])
    expect(pendientes).toHaveLength(1)

    responder()
    await pendientes[0]
    expect(entregas.map((e) => e.status)).toEqual(["SUCCESS", "SUCCESS"])
  })

  it("una entrega que falla no corta a las demás", async () => {
    let n = 0
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (n++ === 0) throw new Error("ECONNREFUSED")
      return new Response("ok", { status: 200 })
    }))

    await emitWebhookEvent("org-1", "venta.completada", { id: "v1" })
    await expect(pendientes[0]).resolves.toBeDefined()

    expect(entregas.map((e) => e.status).sort()).toEqual(["FAILED", "SUCCESS"])
  })
})

/** Un aviso suelto se pierde sin dejar rastro: ninguna ruta nueva puede volver a hacerlo. */
describe("nadie dispara un webhook ni un aviso de turno suelto", () => {
  const RAIZ = process.cwd()
  const archivos = ["app", "lib"].flatMap((dir) =>
    readdirSync(join(RAIZ, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !f.includes("__tests__"))
      .map((f) => `${dir}/${f.split(sep).join("/")}`)
  )

  it.each(["emitWebhookEvent", "notifyTurno"])("%s va dentro de despuesDeResponder o se espera", (funcion) => {
    // inventario-eventos los lanza todos por `lanzar`, que ya usa despuesDeResponder.
    const llamadas = archivos
      .filter((f) => f !== "lib/inventario-eventos.ts")
      .flatMap((f) =>
        readFileSync(join(RAIZ, f), "utf8")
          .split("\n")
          .map((linea, i) => ({ donde: `${f}:${i + 1}`, linea, previa: "" }))
          .map((l, i, todas) => ({ ...l, previa: todas[i - 1]?.linea ?? "" }))
          .filter((l) => new RegExp(`(?<!function )\\b${funcion}\\(`).test(l.linea) && !/^\s*(\*|\/\/)/.test(l.linea))
      )
    expect(llamadas.length).toBeGreaterThan(0)

    const sueltas = llamadas.filter(
      ({ linea, previa }) =>
        !new RegExp(`(despuesDeResponder\\(|await )\\s*${funcion}\\(`).test(linea) &&
        !/despuesDeResponder\(\s*$/.test(previa)
    )
    expect(sueltas.map((l) => l.donde)).toEqual([])
  })
})

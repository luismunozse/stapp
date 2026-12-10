import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

// La 429 NO se probó contra una base. Este test cuida el texto y, sobre todo,
// la premisa de la que depende: que ninguna de estas funciones se llame con un
// cliente que no sea el de servicio.
const raiz = join(__dirname, "..")
const dir = join(raiz, "supabase", "migrations")
const sinComentarios = (s: string) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
const codigo = sinComentarios(readFileSync(join(dir, "429_permisos_rpcs_y_listas_de_espera.sql"), "utf8"))
const rollback = sinComentarios(readFileSync(join(dir, "rollback", "429_rollback.sql"), "utf8"))

/** Nombres entre comillas simples del primer ARRAY[...] del archivo. */
function nombresDelArray(sql: string): string[] {
  const inicio = sql.indexOf("ARRAY[")
  const fin = sql.indexOf("]", inicio)
  return [...sql.slice(inicio, fin).matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
}

function archivosTs(carpeta: string, salida: string[] = []): string[] {
  for (const nombre of readdirSync(carpeta)) {
    if (nombre === "node_modules" || nombre === "__tests__" || nombre.startsWith(".")) continue
    const ruta = join(carpeta, nombre)
    if (statSync(ruta).isDirectory()) archivosTs(ruta, salida)
    else if (/\.tsx?$/.test(nombre) && !/\.test\.tsx?$/.test(nombre)) salida.push(ruta)
  }
  return salida
}

const nombres = nombresDelArray(codigo)

describe("migración 429: permisos de RPCs y listas de espera", () => {
  it("no maneja su propia transacción (db-run la envuelve)", () => {
    expect(codigo).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
    expect(rollback).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
  })

  it("cubre las tres funciones que nombra la auditoría", () => {
    expect(nombres).toEqual(
      expect.arrayContaining(["increment_cotizacion_visto", "reservar_stock_catalogo", "liberar_reserva_catalogo"])
    )
  })

  it("cubre las funciones de stock que reciben solo un id, sin organización", () => {
    expect(nombres).toEqual(
      expect.arrayContaining([
        "add_repuesto_inventario",
        "remove_repuesto_inventario",
        "consumir_reservas_orden",
        "liberar_reservas_orden",
        "descontar_stock_deposito",
        "incrementar_stock_deposito",
        "asegurar_fila_deposito",
      ])
    )
  })

  it("cubre las funciones que redefine la 427", () => {
    expect(nombres).toEqual(
      expect.arrayContaining([
        "ensamblar_kit_atomic",
        "desensamblar_kit_atomic",
        "transferir_stock_atomic",
        "apply_precios_batch",
        "lotes_proximos_vencer",
      ])
    )
  })

  it("no repite nombres", () => {
    expect(new Set(nombres).size).toBe(nombres.length)
  })

  it("cada nombre de la lista es una función que existe en las migraciones", () => {
    const todas = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("\n")
    for (const nombre of nombres) {
      expect(todas, `no hay CREATE de ${nombre}`).toMatch(
        new RegExp(`CREATE (OR REPLACE )?FUNCTION (public\\.)?${nombre}\\s*\\(`, "i")
      )
    }
  })

  it("ninguna función de la lista es de trigger (un REVOKE ahí no cambia nada y confunde)", () => {
    const todas = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("\n")
    for (const nombre of nombres) {
      expect(todas, `${nombre} es función de trigger`).not.toMatch(
        new RegExp(`FUNCTION (public\\.)?${nombre}\\s*\\(\\s*\\)\\s*RETURNS TRIGGER`, "i")
      )
    }
  })

  it("revoca a PUBLIC, anon y authenticated y deja service_role, por cada firma que exista", () => {
    expect(codigo).toMatch(/WHERE n\.nspname = 'public' AND p\.proname = v_nombre/)
    expect(codigo).toMatch(/format\('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn\.firma\)/)
    expect(codigo).toMatch(/format\('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn\.firma\)/)
  })

  it("una función que no existe se informa y no aborta", () => {
    expect(codigo).toMatch(/IF NOT v_hallada THEN\s+RAISE NOTICE/)
    expect(codigo).not.toMatch(/RAISE EXCEPTION/)
  })

  describe("premisa: la app solo llama estas funciones con el cliente de servicio", () => {
    const fuentes = ["app", "lib", "components", "hooks"]
      .flatMap((c) => archivosTs(join(raiz, c)))
      .map((ruta) => ({ ruta, texto: readFileSync(ruta, "utf8") }))

    it("toda llamada .rpc() a una función de la lista sale de supabaseAdmin", () => {
      const sospechosas: string[] = []
      for (const { ruta, texto } of fuentes) {
        for (const nombre of nombres) {
          let desde = 0
          for (;;) {
            const i = texto.indexOf(`rpc("${nombre}"`, desde)
            if (i === -1) break
            desde = i + 1
            // El receptor puede estar en la línea anterior (`await supabaseAdmin\n.rpc(`).
            const antes = texto.slice(Math.max(0, i - 80), i)
            if (!/supabaseAdmin\s*\.\s*$/.test(antes)) sospechosas.push(`${ruta}: ${nombre}`)
          }
        }
      }
      expect(sospechosas).toEqual([])
    })

    it("nadie importa el cliente con la anon key (`supabase`, `createSupabaseClient`)", () => {
      // Se mira el import y no el nombre de la variable: lib/orden-transicion.ts
      // recibe el cliente por parámetro y lo llama `supabase`, pero todos sus
      // llamadores le pasan supabaseAdmin.
      const usos: string[] = []
      for (const { ruta, texto } of fuentes) {
        for (const m of texto.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']@\/lib\/supabase["']/g)) {
          const importados = m[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0])
          if (importados.some((n) => n === "supabase" || n === "createSupabaseClient")) usos.push(ruta)
        }
      }
      expect(usos).toEqual([])
    })

    it("waitlist y newsletter solo se tocan con supabaseAdmin", () => {
      const tocan = fuentes.filter(({ texto }) => /from\("(ios_waitlist|newsletter_subscribers)"\)/.test(texto))
      expect(tocan.length).toBeGreaterThan(0)
      for (const { ruta, texto } of tocan) {
        for (const m of texto.matchAll(/from\("(ios_waitlist|newsletter_subscribers)"\)/g)) {
          const antes = texto.slice(Math.max(0, m.index! - 80), m.index!)
          expect(antes, ruta).toMatch(/supabaseAdmin\s*\.\s*$/)
        }
      }
    })
  })

  describe("waitlist y newsletter", () => {
    it("la política de lectura pasa a service_role, solo si existe", () => {
      expect(codigo).toContain("('ios_waitlist', 'Admins pueden ver waitlist iOS')")
      expect(codigo).toContain("('newsletter_subscribers', 'Admins pueden ver suscriptores')")
      expect(codigo).toMatch(/IF EXISTS \(\s*SELECT 1 FROM pg_policies/)
      expect(codigo).toMatch(/format\('ALTER POLICY %I ON public\.%I TO service_role', v_par\.politica, v_par\.tabla\)/)
    })

    it("los nombres de las políticas son los de las migraciones 045 y 120", () => {
      expect(readFileSync(join(dir, "045_ios_waitlist.sql"), "utf8")).toContain('"Admins pueden ver waitlist iOS"')
      expect(readFileSync(join(dir, "120_newsletter_subscribers.sql"), "utf8")).toContain('"Admins pueden ver suscriptores"')
    })

    it("además saca los privilegios de tabla a anon y authenticated", () => {
      expect(codigo).toMatch(/format\('REVOKE ALL ON TABLE public\.%I FROM PUBLIC, anon, authenticated', v_par\.tabla\)/)
      expect(codigo).toMatch(/format\('GRANT ALL ON TABLE public\.%I TO service_role', v_par\.tabla\)/)
    })
  })

  describe("rollback", () => {
    it("devuelve EXECUTE a las mismas funciones", () => {
      const delRollback = [...rollback.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
      for (const nombre of nombres) expect(delRollback, nombre).toContain(nombre)
    })

    it("a las de catálogo solo les devuelve authenticated (PUBLIC y anon ya estaban revocados)", () => {
      const bloque = rollback.slice(rollback.indexOf("ARRAY['reservar_stock_catalogo', 'liberar_reserva_catalogo']"))
      expect(bloque).toMatch(/format\('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_fn\.firma\)/)
      const primerArray = rollback.slice(rollback.indexOf("ARRAY["), rollback.indexOf("] LOOP"))
      expect(primerArray).not.toMatch(/reservar_stock_catalogo|liberar_reserva_catalogo/)
    })

    it("vuelve a abrir las dos políticas al rol public", () => {
      expect(rollback).toMatch(/format\('ALTER POLICY %I ON public\.%I TO public', v_par\.politica, v_par\.tabla\)/)
    })
  })
})

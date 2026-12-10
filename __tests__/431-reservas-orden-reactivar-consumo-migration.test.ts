import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

// La 431 NO se probó contra una base (se escribió sin acceso a una). Este test
// cuida las invariantes del texto: reserva propia por libro de movimientos,
// reactivación todo-o-nada, consumo por repuesto y rollback exacto.
const dir = join(__dirname, "..", "supabase", "migrations")
const crudo = (...ruta: string[]) => readFileSync(join(dir, ...ruta), "utf8")
const sinComentarios = (s: string) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
const sinEspacios = (s: string) => s.replace(/\s+/g, " ").trim()

const codigo = sinComentarios(crudo("431_reservas_orden_reactivar_y_consumo_parcial.sql"))
const rollbackCrudo = crudo("rollback", "431_rollback.sql")
const rollback = sinComentarios(rollbackCrudo)

/** Desde "CREATE OR REPLACE FUNCTION <nombre>" hasta el "$function$;" que la cierra. */
function funcion(texto: string, nombre: string): string {
  const inicio = texto.indexOf(`CREATE OR REPLACE FUNCTION ${nombre}(`)
  expect(inicio, `no se encontró ${nombre}`).toBeGreaterThanOrEqual(0)
  const fin = texto.indexOf("$function$;", inicio)
  return texto.slice(inicio, fin + "$function$;".length)
}

const reactivar = funcion(codigo, "public.reactivar_orden_cancelada")
const liberar = funcion(codigo, "public.liberar_reservas_orden")
const consumir = funcion(codigo, "public.consumir_reservas_orden")

describe("migración 431: reservas de repuestos de órdenes", () => {
  it("no maneja su propia transacción (db-run la envuelve)", () => {
    expect(codigo).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
    expect(rollback).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
  })

  it("consumir y liberar conservan la firma (y con ella los permisos de la 429)", () => {
    const firma = /\(\s*p_orden_id text, p_user_id text, p_deposito_id text DEFAULT NULL::text\s*\)\s*RETURNS jsonb/
    expect(consumir).toMatch(firma)
    expect(liberar).toMatch(firma)
  })

  it("las funciones nuevas quedan solo para service_role", () => {
    for (const firma of ["public.reserva_orden_pendiente(TEXT)", "public.reactivar_orden_cancelada(TEXT, TEXT, TEXT)"]) {
      expect(codigo).toContain(`REVOKE EXECUTE ON FUNCTION ${firma} FROM PUBLIC, anon, authenticated;`)
      expect(codigo).toContain(`GRANT EXECUTE ON FUNCTION ${firma} TO service_role;`)
    }
  })

  it("la reserva viva de una orden sale del libro de movimientos referenciado a ella", () => {
    const fn = codigo.slice(codigo.indexOf("FUNCTION public.reserva_orden_pendiente"), codigo.indexOf("COMMENT ON FUNCTION public.reserva_orden_pendiente"))
    expect(fn).toMatch(/mi\.referencia_tipo = 'orden_servicio'/)
    expect(fn).toMatch(/mi\.tipo IN \('RESERVA', 'LIBERACION_RESERVA'\)/)
    expect(fn).toMatch(/HAVING SUM\(CASE WHEN mi\.tipo = 'RESERVA' THEN mi\.cantidad ELSE -mi\.cantidad END\) > 0/)
  })

  describe("reactivar_orden_cancelada (3.1)", () => {
    it("bloquea la orden y exige que siga CANCELADO", () => {
      expect(reactivar).toMatch(/FROM ordenes_servicio\s+WHERE id = p_orden_id\s+FOR UPDATE;/)
      expect(reactivar).toMatch(/IF v_estado::TEXT <> 'CANCELADO' THEN/)
      expect(reactivar).toContain("'ORDEN_NO_CANCELADA'")
    })

    it("valida todo antes de reservar: con faltantes devuelve error sin tocar nada", () => {
      const validacion = reactivar.indexOf("'STOCK_INSUFICIENTE'")
      const primerUpdate = reactivar.indexOf("UPDATE inventario")
      expect(validacion).toBeGreaterThan(0)
      expect(primerUpdate).toBeGreaterThan(validacion)
      expect(reactivar).toMatch(/IF v_item\.a_reservar > \(v_item\.stock - v_item\.stock_reservado\) THEN/)
    })

    it("reserva solo lo que le falta a la orden (cantidad cargada - reserva viva)", () => {
      expect(reactivar).toMatch(/GREATEST\(p\.cantidad - COALESCE\(r\.cantidad, 0\), 0\) AS a_reservar/)
      expect(reactivar).toMatch(/LEFT JOIN reserva_orden_pendiente\(p_orden_id\) r/)
    })

    it("reserva global y por depósito, con asiento RESERVA, y cambia el estado en la misma transacción", () => {
      expect(reactivar).toMatch(/SET stock_reservado = stock_reservado \+ v_item\.a_reservar/)
      expect(reactivar).toMatch(/reservar_stock_deposito\(/)
      expect(reactivar).toMatch(/'RESERVA', v_item\.a_reservar/)
      expect(reactivar).toMatch(/UPDATE ordenes_servicio\s+SET estado = v_estado_nuevo/)
    })

    it("no permite 'reactivar' a CANCELADO", () => {
      expect(reactivar).toMatch(/IF p_estado_nuevo IS NULL OR p_estado_nuevo = 'CANCELADO' THEN/)
    })
  })

  describe("liberar_reservas_orden", () => {
    it("no hace nada si la orden ya no está cancelada", () => {
      expect(liberar).toMatch(/FOR UPDATE;/)
      expect(liberar).toMatch(/IF v_estado <> 'CANCELADO' THEN\s+RETURN/)
    })

    it("libera la reserva viva propia, no LEAST(cantidad de la fila, stock_reservado)", () => {
      expect(liberar).toMatch(/FROM reserva_orden_pendiente\(p_orden_id\) r/)
      expect(liberar).toMatch(/v_cantidad_liberar := LEAST\(v_res\.cantidad, v_stock_reservado\);/)
      expect(liberar).not.toMatch(/LEAST\(v_rep\.cantidad, v_stock_reservado\)/)
    })
  })

  describe("consumir_reservas_orden (3.1 y 3.6)", () => {
    it("baja la reserva solo hasta la reserva propia de la orden", () => {
      expect(consumir).toMatch(/FROM reserva_orden_pendiente\(p_orden_id\) r;/)
      expect(consumir).toMatch(/LEAST\(v_rep\.cantidad, v_reserva_propia, v_stock_reservado\)/)
      expect(consumir).not.toMatch(/v_cantidad_reservada := LEAST\(v_rep\.cantidad, v_stock_reservado\);/)
    })

    it("cada repuesto va en su propio sub-bloque con EXCEPTION: uno que falla no aborta a los demás", () => {
      const loop = consumir.slice(consumir.indexOf("LOOP"), consumir.lastIndexOf("END LOOP"))
      expect(loop).toMatch(/^\s*LOOP\s+BEGIN/)
      expect(loop).toMatch(/EXCEPTION WHEN OTHERS THEN/)
      expect(consumir).toMatch(/'itemsPendientes', v_pendientes/)
    })

    it("un repuesto sin stock global se saltea e informa, sin forzar el descuento", () => {
      expect(consumir).toMatch(/IF v_stock < v_rep\.cantidad THEN[\s\S]*?'STOCK_INSUFICIENTE'[\s\S]*?CONTINUE;/)
    })

    it("sigue descontando el detalle por depósito en modo drain (invariante stock = suma por depósito)", () => {
      expect(consumir).toMatch(/descontar_stock_deposito\(\s*v_rep\.inventario_id, v_org_id, v_dep_objetivo, v_rep\.cantidad, false\)/)
      expect(consumir).toMatch(/SET stock = stock - v_rep\.cantidad,/)
    })

    it("actualiza el contador de reserva propia recién después del INSERT del movimiento", () => {
      expect(consumir.indexOf("v_reservas := jsonb_set(")).toBeGreaterThan(consumir.indexOf("'SALIDA', v_rep.cantidad"))
    })
  })

  describe("rollback", () => {
    it("restaura EXACTAMENTE liberar_reservas_orden de la 222", () => {
      const anterior = funcion(crudo("222_auto_resolver_deposito_por_sucursal.sql"), "public.liberar_reservas_orden")
      expect(sinEspacios(funcion(rollbackCrudo, "public.liberar_reservas_orden"))).toBe(sinEspacios(anterior))
    })

    it("restaura EXACTAMENTE consumir_reservas_orden de la 285", () => {
      const anterior = funcion(crudo("285_fix_consumo_reservas_al_entregar.sql"), "public.consumir_reservas_orden")
      expect(sinEspacios(funcion(rollbackCrudo, "public.consumir_reservas_orden"))).toBe(sinEspacios(anterior))
    })

    it("borra las funciones nuevas, la helper después de quien la usa", () => {
      expect(rollback).toMatch(/DROP FUNCTION IF EXISTS public\.reactivar_orden_cancelada\(TEXT, TEXT, TEXT\);/)
      const dropHelper = rollback.indexOf("DROP FUNCTION IF EXISTS public.reserva_orden_pendiente(TEXT);")
      expect(dropHelper).toBeGreaterThan(rollback.lastIndexOf("$function$;"))
    })

    it("la 222 y la 285 son las últimas definiciones anteriores a la 431", () => {
      const ultima = (nombre: string) =>
        readdirSync(dir)
          .filter((f) => /^\d{3}[a-z]?_.*\.sql$/.test(f) && f < "431")
          .sort()
          .filter((f) =>
            new RegExp(`CREATE OR REPLACE FUNCTION (public\\.)?${nombre}\\s*\\(`, "i").test(sinComentarios(crudo(f)))
          )
          .pop()
      expect(ultima("liberar_reservas_orden")).toMatch(/^222_/)
      expect(ultima("consumir_reservas_orden")).toMatch(/^285_/)
    })
  })
})

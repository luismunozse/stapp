import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// La 427 NO se probó contra una base (se escribió sin acceso a una). Este test
// cuida las invariantes del texto; antes de aplicarla hay que correrla en
// dry-run con scripts/db-run.mjs.
const dir = join(__dirname, "..", "supabase", "migrations")
const sinComentarios = (s: string) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
const codigo = sinComentarios(
  readFileSync(join(dir, "427_inventario_kits_transferencias_precios_lotes.sql"), "utf8")
)
const rollback = sinComentarios(readFileSync(join(dir, "rollback", "427_rollback.sql"), "utf8"))

/** Texto de una función, desde su CREATE hasta el CREATE siguiente. */
function funcion(sql: string, nombre: string): string {
  const inicio = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nombre}(`)
  expect(inicio, `falta ${nombre}`).toBeGreaterThanOrEqual(0)
  const siguiente = sql.indexOf("CREATE OR REPLACE FUNCTION ", inicio + 10)
  return sql.slice(inicio, siguiente === -1 ? undefined : siguiente)
}

describe("migración 427: kits, transferencias, historial de precios y lotes", () => {
  it("no maneja su propia transacción (db-run la envuelve)", () => {
    expect(codigo).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
    expect(rollback).not.toMatch(/^\s*(BEGIN|COMMIT)\s*;/im)
  })

  it("mantiene las firmas (si no, crea sobrecargas y la app sigue llamando a la vieja)", () => {
    expect(codigo).toMatch(
      /FUNCTION ensamblar_kit_atomic\(\s*p_kit_id\s+TEXT,\s*p_cantidad_a_ensamblar\s+INTEGER,\s*p_org_id\s+TEXT,\s*p_user_id\s+TEXT,\s*p_deposito_id\s+TEXT DEFAULT NULL,\s*p_motivo\s+TEXT DEFAULT NULL\s*\)/
    )
    expect(codigo).toMatch(
      /FUNCTION desensamblar_kit_atomic\(\s*p_kit_id\s+TEXT,\s*p_cantidad\s+INTEGER,\s*p_org_id\s+TEXT,\s*p_user_id\s+TEXT,\s*p_deposito_id\s+TEXT DEFAULT NULL,\s*p_motivo\s+TEXT DEFAULT NULL\s*\)/
    )
    expect(codigo).toMatch(
      /FUNCTION transferir_stock_atomic\(\s*p_inventario_id\s+TEXT,\s*p_organization_id\s+TEXT,\s*p_user_id\s+TEXT,\s*p_deposito_origen\s+TEXT,\s*p_deposito_destino\s+TEXT,\s*p_cantidad\s+INTEGER,\s*p_motivo\s+TEXT DEFAULT NULL\s*\)/
    )
    expect(codigo).toMatch(
      /FUNCTION apply_precios_batch\(\s*p_organization_id\s+TEXT,\s*p_user_id\s+TEXT,\s*p_motivo\s+TEXT,\s*p_updates\s+JSONB\s*\)/
    )
    expect(codigo).toMatch(
      /FUNCTION lotes_proximos_vencer\(\s*p_organization_id\s+TEXT,\s*p_dias_anticipacion\s+INTEGER DEFAULT 30\s*\)/
    )
  })

  describe("kits sin depósito", () => {
    it("ensamblar: los componentes salen del detalle por depósito y el kit entra al principal", () => {
      const fn = funcion(codigo, "ensamblar_kit_atomic")
      expect(fn).toMatch(
        /ELSE\s+v_dep_mov := descontar_stock_deposito\(\s*v_comp_row\.componente_id, p_org_id, NULL, v_consumir, false\);/
      )
      expect(fn).toMatch(
        /ELSE\s+v_dep_mov := incrementar_stock_deposito\(\s*p_kit_id, p_org_id, NULL, p_cantidad_a_ensamblar\);/
      )
    })

    it("desensamblar: el kit sale del detalle por depósito y los componentes entran al principal", () => {
      const fn = funcion(codigo, "desensamblar_kit_atomic")
      expect(fn).toMatch(/ELSE\s+v_dep_mov := descontar_stock_deposito\(p_kit_id, p_org_id, NULL, p_cantidad, false\);/)
      expect(fn).toMatch(
        /ELSE\s+v_dep_mov := incrementar_stock_deposito\(\s*v_comp_row\.componente_id, p_org_id, NULL, v_devolver\);/
      )
    })

    it("el total se valida ANTES de tocar el detalle (el modo drain asume que alcanza)", () => {
      const ensamblar = funcion(codigo, "ensamblar_kit_atomic")
      expect(ensamblar.indexOf("IF v_disponible < v_consumir THEN")).toBeLessThan(
        ensamblar.indexOf("descontar_stock_deposito(")
      )
      const desensamblar = funcion(codigo, "desensamblar_kit_atomic")
      expect(desensamblar.indexOf("IF v_kit.stock < p_cantidad THEN")).toBeLessThan(
        desensamblar.indexOf("descontar_stock_deposito(")
      )
    })

    it("los movimientos guardan el depósito efectivo, no el parámetro (que puede ser NULL)", () => {
      for (const nombre of ["ensamblar_kit_atomic", "desensamblar_kit_atomic"]) {
        const fn = funcion(codigo, nombre)
        const inserts = fn.split("INSERT INTO movimientos_inventario").slice(1)
        expect(inserts).toHaveLength(2)
        for (const ins of inserts) {
          const valores = ins.slice(ins.indexOf("VALUES"), ins.indexOf(");"))
          expect(valores).toMatch(/v_dep_mov,/)
          expect(valores).not.toMatch(/p_deposito_id,/)
        }
      }
    })

    it("con depósito explícito sigue validando el stock de ESE depósito", () => {
      expect(funcion(codigo, "ensamblar_kit_atomic")).toMatch(
        /IF NOT FOUND OR \(v_dep_row\.stock - v_dep_row\.stock_reservado\) < v_consumir THEN/
      )
      expect(funcion(codigo, "desensamblar_kit_atomic")).toMatch(/IF NOT FOUND OR v_dep_kit_row\.stock < p_cantidad THEN/)
    })
  })

  describe("transferencias", () => {
    const fn = funcion(codigo, "transferir_stock_atomic")

    it("bloquea las dos filas en orden de deposito_id, antes de leer el origen", () => {
      const lock = fn.match(
        /PERFORM 1 FROM inventario_depositos\s+WHERE inventario_id = p_inventario_id\s+AND deposito_id IN \(p_deposito_origen, p_deposito_destino\)\s+ORDER BY deposito_id\s+FOR UPDATE;/
      )
      expect(lock).not.toBeNull()
      expect(fn.indexOf(lock![0])).toBeLessThan(fn.indexOf("SELECT * INTO v_origen_row"))
    })

    it("asegura la fila del destino antes del lock (si no, no hay nada que bloquear)", () => {
      const asegurar = fn.indexOf("PERFORM asegurar_fila_deposito(p_inventario_id, p_deposito_destino, p_organization_id);")
      expect(asegurar).toBeGreaterThanOrEqual(0)
      expect(asegurar).toBeLessThan(fn.indexOf("ORDER BY deposito_id"))
    })

    it("ya no declara el orden que calculaba y no usaba", () => {
      expect(fn).not.toMatch(/v_first_id|v_second_id/)
    })

    it("sigue validando disponible (stock - reservado) en el origen", () => {
      expect(fn).toMatch(/v_disponible_origen := v_origen_row\.stock - v_origen_row\.stock_reservado;/)
    })
  })

  describe("historial de precios", () => {
    it("el trigger se saltea cuando apply_precios_batch avisa que escribe su fila", () => {
      const trigger = funcion(codigo, "registrar_cambio_precio")
      expect(trigger).toMatch(
        /IF current_setting\('app\.historial_precios_manual', true\) = '1' THEN\s+RETURN NEW;\s+END IF;/
      )
      // Para todo lo demás (edición a mano, etc.) sigue registrando.
      expect(trigger).toMatch(/INSERT INTO historial_precios/)
    })

    it("apply_precios_batch prende el aviso antes del primer UPDATE y lo apaga al terminar", () => {
      const fn = funcion(codigo, "apply_precios_batch")
      const prende = fn.indexOf("set_config('app.historial_precios_manual', '1', true)")
      const apaga = fn.indexOf("set_config('app.historial_precios_manual', '0', true)")
      expect(prende).toBeGreaterThanOrEqual(0)
      expect(prende).toBeLessThan(fn.indexOf("UPDATE inventario"))
      expect(apaga).toBeGreaterThan(fn.indexOf("END LOOP;"))
      expect(apaga).toBeLessThan(fn.indexOf("RETURN jsonb_build_object("))
    })

    it("apply_precios_batch conserva su fila con usuario y motivo", () => {
      expect(funcion(codigo, "apply_precios_batch")).toMatch(
        /INSERT INTO historial_precios \([\s\S]*?motivo, usuario_id, organization_id[\s\S]*?v_motivo,\s*p_user_id,\s*p_organization_id/
      )
    })
  })

  describe("lotes por vencer", () => {
    it("hoy_de_organizacion usa la zona horaria de la organización", () => {
      const fn = funcion(codigo, "hoy_de_organizacion")
      expect(fn).toMatch(/NOW\(\) AT TIME ZONE COALESCE\(/)
      expect(fn).toMatch(/SELECT o\.zona_horaria FROM organizations o WHERE o\.id = p_org_id/)
      expect(fn).toMatch(/'America\/Argentina\/Buenos_Aires'/)
    })

    it("el helper nace cerrado a service_role", () => {
      expect(codigo).toMatch(/REVOKE EXECUTE ON FUNCTION hoy_de_organizacion\(TEXT\) FROM PUBLIC, anon, authenticated;/)
      expect(codigo).toMatch(/GRANT EXECUTE ON FUNCTION hoy_de_organizacion\(TEXT\) TO service_role;/)
    })

    it("lotes_proximos_vencer ya no usa CURRENT_DATE", () => {
      const fn = funcion(codigo, "lotes_proximos_vencer")
      expect(fn).not.toMatch(/CURRENT_DATE/)
      expect(fn).toMatch(/v_hoy DATE := hoy_de_organizacion\(p_organization_id\);/)
      expect(fn).toMatch(/\(l\.fecha_vencimiento - v_hoy\)::INTEGER AS dias_restantes/)
    })
  })

  describe("rollback", () => {
    it("repone las seis funciones y borra el helper", () => {
      for (const nombre of [
        "ensamblar_kit_atomic",
        "desensamblar_kit_atomic",
        "transferir_stock_atomic",
        "registrar_cambio_precio",
        "apply_precios_batch",
        "lotes_proximos_vencer",
      ]) {
        expect(rollback).toContain(`CREATE OR REPLACE FUNCTION ${nombre}(`)
      }
      expect(rollback).toMatch(/DROP FUNCTION IF EXISTS hoy_de_organizacion\(TEXT\);/)
    })

    it("no deja nada de la 427 en los textos repuestos", () => {
      expect(rollback).not.toMatch(/v_dep_mov|descontar_stock_deposito|incrementar_stock_deposito/)
      expect(rollback).not.toMatch(/historial_precios_manual/)
      expect(rollback).not.toMatch(/asegurar_fila_deposito/)
      expect(funcion(rollback, "lotes_proximos_vencer")).toMatch(/CURRENT_DATE/)
    })

    it("borra el helper después de reponer la función que lo usaba", () => {
      expect(rollback.indexOf("DROP FUNCTION IF EXISTS hoy_de_organizacion")).toBeGreaterThan(
        rollback.indexOf("CREATE OR REPLACE FUNCTION lotes_proximos_vencer(")
      )
    })
  })
})

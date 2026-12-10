import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { DEFAULT_TIMEZONE } from "@/lib/timezone"

const leer = (p: string) => readFileSync(path.join(process.cwd(), "supabase/migrations", p), "utf8")
const m433 = leer("433_cortes_de_dia_en_zona_de_la_org.sql")
const rb433 = leer("rollback/433_rollback.sql")

const fn = (sql: string, inicio: string, fin: string) => {
  const desde = sql.indexOf(inicio)
  expect(desde).toBeGreaterThan(-1)
  const hasta = sql.indexOf(fin, desde)
  expect(hasta).toBeGreaterThan(desde)
  return sql.slice(desde, hasta + fin.length)
}

const FUNCIONES = [
  {
    nombre: "marcar_lotes_vencidos",
    origen: "424_stock_oc_consolidacion_lotes.sql",
    inicio: "CREATE OR REPLACE FUNCTION marcar_lotes_vencidos(",
    fin: "\n$$;",
    vieja: "AND fecha_vencimiento <= CURRENT_DATE",
    nueva: "AND fecha_vencimiento <= hoy_de_organizacion(p_organization_id)",
  },
  {
    nombre: "registrar_entrada_series",
    origen: "175_lotes_series.sql",
    inicio: "CREATE OR REPLACE FUNCTION registrar_entrada_series(",
    fin: "$$ LANGUAGE plpgsql;",
    vieja: "v_garantia_vence := CURRENT_DATE + (p_garantia_dias || ' days')::INTERVAL;",
    nueva: "v_garantia_vence := hoy_de_organizacion(p_organization_id) + (p_garantia_dias || ' days')::INTERVAL;",
  },
  {
    nombre: "crear_venta_atomica",
    origen: "412_multimoneda_ventas.sql",
    inicio: "CREATE OR REPLACE FUNCTION public.crear_venta_atomica(",
    fin: "$function$\n;",
    vieja: "WHEN v_dias_garantia > 0 THEN CURRENT_DATE + v_dias_garantia",
    nueva:
      "WHEN v_dias_garantia > 0 THEN (NOW() AT TIME ZONE COALESCE(\n" +
      "                  (SELECT o.zona_horaria FROM organizations o WHERE o.id = p_org_id),\n" +
      `                  '${DEFAULT_TIMEZONE}'))::DATE + v_dias_garantia`,
  },
]

describe("migración 433: cortes de día en la zona de la organización", () => {
  for (const f of FUNCIONES) {
    it(`${f.nombre}: es el texto de la ${f.origen.slice(0, 3)} con SOLO el corte de día cambiado`, () => {
      const vieja = fn(leer(f.origen), f.inicio, f.fin)
      const nueva = fn(m433, f.inicio, f.fin)
      expect(nueva).not.toContain("CURRENT_DATE")
      expect(nueva).toContain(f.nueva)
      expect(nueva.replace(f.nueva, f.vieja)).toBe(vieja)
    })

    it(`${f.nombre}: el rollback repone el texto de la ${f.origen.slice(0, 3)}`, () => {
      expect(fn(rb433, f.inicio, f.fin)).toBe(fn(leer(f.origen), f.inicio, f.fin))
    })
  }

  it("ninguna pasa a SECURITY DEFINER y los permisos de service_role quedan explícitos", () => {
    const codigo = m433.replace(/^\s*--.*$/gm, "")
    expect(codigo).not.toMatch(/SECURITY DEFINER/i)
    expect(m433).toContain("GRANT EXECUTE ON FUNCTION marcar_lotes_vencidos(TEXT) TO service_role;")
    expect(m433).toContain(
      "GRANT EXECUTE ON FUNCTION registrar_entrada_series(TEXT, TEXT, TEXT, TEXT[], TEXT, NUMERIC, TEXT, INTEGER) TO service_role;"
    )
    expect(m433).not.toMatch(/GRANT[^;]*crear_venta_atomica/)
  })
})

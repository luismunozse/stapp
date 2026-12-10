// @vitest-environment node
/**
 * El arqueo (fetchMovimientosDia) leía cada fuente una sola vez y descartaba `error`: pasadas las
 * 1000 filas de PostgREST sumaba de menos, y una consulta caída se leía como "sin movimientos".
 * El cierre de caja guardaba ese total parcial.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { fetchMovimientosDia, computeTotales } from "@/lib/caja-utils"

const DESDE = "2026-11-01T00:00:00Z"
const HASTA = "2026-11-30T23:59:59Z"
const n = (i: number) => String(i).padStart(5, "0")

const movimiento = (i: number) => ({
  id: `mov-${n(i)}`,
  organization_id: "org-1",
  sucursal_id: null,
  tipo: "INGRESO",
  monto: "10",
  metodo_pago: "EFECTIVO",
  concepto: "Ingreso",
  observaciones: null,
  // Many rows share the same instant: the pages must still not overlap.
  fecha: `2026-11-10T10:00:${String(i % 3).padStart(2, "0")}Z`,
  afecta_rentabilidad: true,
})

const deposito = (i: number) => ({
  id: `dep-${n(i)}`,
  organization_id: "org-1",
  sucursal_id: null,
  tipo: "DEPOSITO",
  monto: "5",
  metodo_pago: "TRANSFERENCIA",
  created_at: "2026-11-12T10:00:00Z",
  observaciones: null,
  cliente_id: "cli-1",
})

describe("fetchMovimientosDia: paginado y errores", () => {
  beforeEach(() => vi.clearAllMocks())

  it("suma los movimientos pasados la fila 1000 de cada fuente, sin repetir ninguno", async () => {
    montarSupabaseEnMemoria(
      {
        movimientos_caja: Array.from({ length: 2300 }, (_, i) => movimiento(i)),
        cuenta_corriente: Array.from({ length: 1200 }, (_, i) => deposito(i)),
      },
      { maxFilas: 1000 }
    )

    const movimientos = await fetchMovimientosDia("org-1", DESDE, HASTA)

    expect(movimientos).toHaveLength(3500)
    expect(new Set(movimientos.map((m) => `${m.fuente}:${m.id}`)).size).toBe(3500)
    const totales = computeTotales(movimientos)
    expect(totales.totalIngresos).toBe(2300 * 10 + 1200 * 5)
    expect(totales.totalIngresosEfectivo).toBe(2300 * 10)
  })

  it.each(["cobros_orden", "pagos_parciales", "pagos_venta", "cuenta_corriente", "movimientos_caja"])(
    "lanza si falla la lectura de %s: un error no es \"sin movimientos\"",
    async (tabla) => {
      montarSupabaseEnMemoria(
        { movimientos_caja: [movimiento(1)] },
        { errorDeLectura: { [tabla]: { code: "57014", message: "statement timeout" } } }
      )

      await expect(fetchMovimientosDia("org-1", DESDE, HASTA)).rejects.toThrow(/statement timeout/)
    }
  )
})

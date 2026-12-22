// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const { filas } = vi.hoisted(() => ({ filas: { value: [] as Record<string, unknown>[] } }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: (tabla: string) => {
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.eq = () => q
      q.single = async () => ({ data: { id: "o1", tipo_dispositivo: "AUTO", recepcion_sin_danos: false }, error: null })
      q.order = async () => ({ data: tabla === "orden_danos" ? filas.value : [], error: null })
      return q
    },
  },
}))

import { listarDanosOrden } from "@/lib/ordenes/danos-server"

const pin = (momento: string, diagrama: string) => ({ id: "d", numero: 1, diagrama, vista: "frente", x: 0.5, y: 0.5, tipo: "golpe", momento })
const diagramaDe = async () => (await listarDanosOrden("o1", "org1", { incluirAutor: false })).diagrama

describe("listarDanosOrden: con qué dibujo se muestra un auto", () => {
  beforeEach(() => { filas.value = [] })

  it("sin daños marcados usa el del vehículo", async () => {
    expect(await diagramaDe()).toBe("auto@1")
  })
  it.each(["recepcion", "diagnostico"])("un auto ya marcado sobre el genérico (%s) sigue en el genérico", async (momento) => {
    filas.value = [pin(momento, "generico@1")]
    expect(await diagramaDe()).toBe("generico@1")
  })
})

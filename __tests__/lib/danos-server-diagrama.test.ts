// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const { filas, firmas, recepcionId } = vi.hoisted(() => ({
  filas: { value: [] as Record<string, unknown>[] },
  firmas: { value: {} as Record<string, { data: { firma_cliente: string | null } | null; error: unknown }> },
  recepcionId: { value: null as string | null },
}))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: (tabla: string) => {
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.eq = () => q
      q.single = async () => ({ data: { id: "o1", tipo_dispositivo: "AUTO", recepcion_sin_danos: false, recepcion_id: recepcionId.value }, error: null })
      q.order = async () => ({ data: tabla === "orden_danos" ? filas.value : [], error: null })
      q.maybeSingle = async () => firmas.value[tabla] ?? { data: null, error: null }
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

describe("listarDanosOrden: si el cliente firmó la recepción", () => {
  const firmado = async () => (await listarDanosOrden("o1", "org1", { incluirAutor: false })).firmado
  const firma = (firma_cliente: string | null) => ({ data: { firma_cliente }, error: null })

  beforeEach(() => {
    filas.value = [pin("recepcion", "auto@1")]
    firmas.value = {}
    recepcionId.value = null
  })

  it("sin checklist o con el checklist sin firmar, no", async () => {
    expect(await firmado()).toBe(false)
    firmas.value = { checklist_recepcion: firma(null) }
    expect(await firmado()).toBe(false)
  })
  it("con la firma en el checklist, sí", async () => {
    firmas.value = { checklist_recepcion: firma("abc") }
    expect(await firmado()).toBe(true)
  })
  it("con la firma del lote, solo si la orden vino de una recepción múltiple", async () => {
    firmas.value = { recepciones: firma("abc") }
    expect(await firmado()).toBe(false)
    recepcionId.value = "r1"
    expect(await firmado()).toBe(true)
  })
  it("si la consulta falla devuelve los daños y no afirma la firma", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {})
    firmas.value = { checklist_recepcion: { data: null, error: { message: "x" } } }
    const r = await listarDanosOrden("o1", "org1", { incluirAutor: false })
    expect(r.danos).toHaveLength(1)
    expect(r.firmado).toBe(false)
  })
})

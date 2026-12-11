import { describe, it, expect, beforeEach, vi } from "vitest"
import { mockSupabaseFrom, createChainMock } from "../api/helpers"
import { supabaseAdmin } from "@/lib/supabase"
import { catalogoOrgHash } from "@/lib/account-deletion/storage"
import { limpiarAdjuntosHuerfanos } from "@/lib/catalogo/adjuntos-huerfanos"

const AHORA = new Date("2026-12-11T12:00:00Z")
const VIEJA = "2026-12-09T12:00:00Z"
const NUEVA = "2026-12-11T10:00:00Z"
const carpeta = `${catalogoOrgHash("org-1")}/cotizacion-publica`
const url = (n: string) => `https://storage.test/catalogo/${carpeta}/${n}`

let list: ReturnType<typeof vi.fn>
let remove: ReturnType<typeof vi.fn>

function setup(archivos: Array<{ name: string; created_at: string }>, enUso: string[], lineasError: unknown = null) {
  const lineas = createChainMock(lineasError ? null : [{ adjuntos: enUso }], lineasError)
  lineas.overlaps = vi.fn().mockReturnValue(lineas)
  mockSupabaseFrom({
    catalogo_config: createChainMock([{ organization_id: "org-1" }]),
    items_cotizacion: lineas,
  })
  list = vi.fn().mockResolvedValue({ data: archivos.map((a) => ({ ...a, id: a.name })), error: null })
  remove = vi.fn().mockResolvedValue({ data: null, error: null })
  vi.mocked(supabaseAdmin.storage.from).mockReturnValue({ list, remove } as never)
  return lineas
}

describe("limpiarAdjuntosHuerfanos", () => {
  beforeEach(() => vi.clearAllMocks())

  it("borra solo las fotos de más de 24 h que ningún pedido usa", async () => {
    const lineas = setup(
      [
        { name: "a.jpg", created_at: VIEJA },
        { name: "b.jpg", created_at: VIEJA },
        { name: "c.jpg", created_at: NUEVA },
      ],
      [url("b.jpg")],
    )
    const r = await limpiarAdjuntosHuerfanos(AHORA)
    expect(list).toHaveBeenCalledWith(carpeta, expect.anything())
    expect(lineas.overlaps).toHaveBeenCalledWith("adjuntos", [url("a.jpg"), url("b.jpg")])
    expect(remove).toHaveBeenCalledWith([`${carpeta}/a.jpg`])
    expect(r).toEqual({ revisadas: 2, borradas: 1, errores: 0 })
  })

  it("si no puede leer los pedidos, no borra nada", async () => {
    setup([{ name: "a.jpg", created_at: VIEJA }], [], { message: "boom" })
    const r = await limpiarAdjuntosHuerfanos(AHORA)
    expect(remove).not.toHaveBeenCalled()
    expect(r.errores).toBe(1)
  })
})

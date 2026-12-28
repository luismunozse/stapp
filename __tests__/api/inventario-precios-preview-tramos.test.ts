// @vitest-environment node
/**
 * POST /api/inventario/precios/preview: los códigos de la planilla se buscan en
 * tramos cortos, porque una lista larga en `.in()` no entra en la URL.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import ExcelJS from "exceljs"
import { mockAuthSuccess, createChainMock, mockSupabaseFrom, createPostRequest } from "./helpers"

import { POST } from "@/app/api/inventario/precios/preview/route"

async function planilla(filas: number): Promise<string> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("Lista")
  ws.addRow(["Código", "Venta"])
  for (let i = 0; i < filas; i++) ws.addRow([`REP-${i}`, 1000 + i])
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer).toString("base64")
}

describe("POST /api/inventario/precios/preview", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess()
  })

  it("busca los códigos de a 200 como mucho", async () => {
    const inventario = createChainMock([])
    mockSupabaseFrom({ inventario })
    const res = await POST(
      createPostRequest({ file: await planilla(450), sheet: "Lista", headerRow: 0, mapping: { codigo: 0, precioVenta: 1 } })
    )
    expect(res.status).toBe(200)
    expect(inventario.in.mock.calls.map(([, codigos]) => codigos.length)).toEqual([200, 200, 50])
  })
})

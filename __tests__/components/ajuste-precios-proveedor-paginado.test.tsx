/** El ajuste de precios de un proveedor alcanza a todos sus productos, no a los primeros 100. */
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn(), showError: vi.fn(), showSuccess: vi.fn() }),
}))
vi.mock("@/components/export/export-button", () => ({ ExportButton: () => null }))
vi.mock("@/hooks/use-moneda", () => ({
  useMoneda: () => ({ config: { monedaLocal: "ARS", monedaExtranjera: "USD", habilitada: false, redondeoConversion: 0 }, tipoCambio: null }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

import { AjustePreciosProveedor, traerProductosDelProveedor } from "@/components/proveedores/ajuste-precios-proveedor"

const TOTAL = 250
const productos = Array.from({ length: TOTAL }, (_, i) => ({
  id: `i-${i}`, codigo: `C${i}`, nombre: `Producto ${i}`, stock: 1, precioCompra: null, precioVenta: 100, moneda: null,
}))
const responder = (cuerpo: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: async () => cuerpo } as Response)

/** Como /api/inventario: nunca más de 100 por pedido, aunque se pida más. */
function apiInventario(input: RequestInfo | URL) {
  const url = new URL(String(input), "http://localhost")
  const page = Number(url.searchParams.get("page") ?? 1)
  const limit = Math.min(100, Number(url.searchParams.get("limit") ?? 20))
  return responder({ data: productos.slice((page - 1) * limit, page * limit), pagination: { total: TOTAL } })
}

describe("productos del ajuste por proveedor", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("trae los 250, cada uno una sola vez", async () => {
    vi.stubGlobal("fetch", vi.fn(apiInventario))
    const items = await traerProductosDelProveedor("/api/inventario?proveedorId=p1")
    expect(items).toHaveLength(TOTAL)
    expect(new Set(items.map((i) => i.id)).size).toBe(TOTAL)
  })

  it("si una página falla no sigue con la lista a medias", async () => {
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) =>
      String(input).includes("page=2") ? responder({ error: "Se cayó" }, 500) : apiInventario(input)
    ))
    await expect(traerProductosDelProveedor("/api/inventario?proveedorId=p1")).rejects.toThrow("Se cayó")
  })

  it("la pantalla avisa que no pudo cargarlos, no que el proveedor no tiene", async () => {
    vi.stubGlobal("fetch", vi.fn(() => responder({ error: "Se cayó" }, 500)))
    render(
      <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
        <AjustePreciosProveedor proveedorId="p1" />
      </SWRConfig>
    )
    expect(await screen.findByText("No se pudieron cargar los productos")).toBeInTheDocument()
  })
})

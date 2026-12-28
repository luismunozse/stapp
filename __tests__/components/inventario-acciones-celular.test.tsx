/**
 * "Más acciones" estaba solo en la tabla de escritorio: desde el celular (tarjetas) y desde la
 * cuadrícula no se podía cargar una merma, transferir, imprimir la etiqueta ni ver lotes y series.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SWRConfig } from "swr"

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d, timezone: "America/Argentina/Buenos_Aires" }),
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm, showError: vi.fn(), showSuccess: vi.fn(), alert: vi.fn() }) }))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({ useTiposDispositivo: () => ({ tipos: [], loading: false }) }))
vi.mock("@/components/inventario/inventario-stats", () => ({ InventarioStats: () => null }))
vi.mock("@/components/inventario/inventario-proveedor-stats", () => ({ InventarioProveedorStats: () => null }))
vi.mock("@/components/inventario/inventario-form", () => ({ InventarioForm: () => <div data-testid="form" /> }))
vi.mock("@/components/inventario/merma-dialog", () => ({
  MermaDialog: (p: Record<string, any>) => <div data-testid="merma">{p.itemId}</div>,
}))
// Los menús de Radix no se abren en jsdom: acá el menú está siempre abierto.
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children, onClick }: { children: React.ReactNode; onClick?: (e: React.MouseEvent) => void }) => <div role="menu" onClick={onClick}>{children}</div>,
  DropdownMenuItem: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => <div role="menuitem" onClick={onClick}>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
}))

import { InventarioList } from "@/components/inventario/inventario-list"

const PRODUCTO = {
  id: "p1", codigo: "BAT-1", nombre: "Batería", descripcion: null, categoria: "Baterías", tipoDispositivo: "CELULAR", stock: 3,
  stockReservado: 0, stockMinimo: 1, precioCompra: 100, precioVenta: 300, imagenUrl: null, deletedAt: null as string | null,
  proveedor: null, ubicacion: null, trackeaLotes: true, trackeaSeries: true,
}

async function abrir(vista: "list" | "grid", producto = PRODUCTO) {
  localStorage.setItem("inventario-view-mode", vista)
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
    ok: true, status: 200, json: async () => (String(url).startsWith("/api/inventario?") ? { data: [producto], total: 1 } : String(url).startsWith("/api/proveedores") ? [] : {}),
  }) as Response))
  const { container } = render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><InventarioList /></SWRConfig>)
  await screen.findAllByText("Batería")
  // En jsdom se dibujan la tarjeta del celular y la tabla: acá interesa lo que está fuera de la tabla.
  return screen.getAllByRole("button", { name: "Más acciones de Batería" }).filter((b) => !b.closest("table") && container.contains(b))
}
const menuDe = (boton: HTMLElement) => within(boton.parentElement!.querySelector("[role=menu]") as HTMLElement)

beforeEach(() => { vi.unstubAllGlobals(); confirm.mockReset().mockResolvedValue(false); localStorage.clear() })

describe("inventario: Más acciones fuera de la tabla", () => {
  it.each(["list", "grid"] as const)("vista %s: ofrece merma, transferir, etiqueta, lotes y series", async (vista) => {
    const [boton] = await abrir(vista)
    const opciones = menuDe(boton).getAllByRole("menuitem").map((o) => o.textContent)
    expect(opciones).toEqual(expect.arrayContaining(["Merma / Ajuste", "Transferir stock", "Imprimir etiqueta", "Lotes / Vencimientos", "Números de serie", "Historial de cambios"]))
  })

  it("en el celular, tocar Merma abre la merma y no la edición del producto", async () => {
    const [boton] = await abrir("list")
    fireEvent.click(menuDe(boton).getByText("Merma / Ajuste"))
    expect(await screen.findByTestId("merma")).toHaveTextContent("p1")
    expect(screen.queryByTestId("form")).not.toBeInTheDocument()
  })

  it("en el celular también se puede eliminar, con confirmación", async () => {
    const [boton] = await abrir("list")
    fireEvent.click(menuDe(boton).getByText("Eliminar"))
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Eliminar ítem" })))
  })

  it("un producto archivado no ofrece mover stock", async () => {
    const [boton] = await abrir("list", { ...PRODUCTO, deletedAt: "2026-12-01T00:00:00Z" })
    const opciones = menuDe(boton).getAllByRole("menuitem").map((o) => o.textContent)
    expect(opciones).toContain("Movimientos")
    expect(opciones).not.toContain("Merma / Ajuste")
    expect(opciones).not.toContain("Transferir stock")
  })
})

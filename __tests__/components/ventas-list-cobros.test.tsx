import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react"
import { SWRConfig } from "swr"
import { VentasList } from "@/components/ventas/ventas-list"

const rol = vi.hoisted(() => ({ value: "ADMIN" }))

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: rol.value } } }) }))
vi.mock("@/hooks/use-telefono-cliente-oculto", () => ({ useTelefonoClienteOculto: () => false }))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showSuccess: vi.fn() }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d.slice(0, 10) }),
}))
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => ({ offlineFetch: vi.fn() }) }))
vi.mock("@/components/export/export-button", () => ({ ExportButton: () => null }))
vi.mock("@/components/pagos/multi-pago-input", () => ({
  MultiPagoInput: () => <div>formulario de pago</div>,
  createPagoLine: (monto: number) => ({ id: "1", monto, metodo: "EFECTIVO" }),
}))

function venta(id: string, numero: number, estado: string, estadoPago: string, saldoPendiente: number) {
  return {
    id, numeroVenta: numero, clienteNombre: "Julian Alvarez", clienteId: null, items: [{ descripcion: "x", cantidad: 1 }],
    total: 459100, montoAbonado: 0, saldoPendiente, estadoPago, metodoPago: "EFECTIVO", estado,
    garantias: [], createdAt: "2026-08-26T12:00:00Z",
  }
}

describe("VentasList — cobros pendientes", () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    rol.value = "ADMIN"
    fetchMock = vi.fn((url: string) => {
      const href = String(url)
      if (href.startsWith("/api/ventas/pendientes")) {
        return Promise.resolve({ ok: true, json: async () => ({ cantidad: 2, saldo: 673800 }) } as Response)
      }
      if (href.startsWith("/api/ventas?")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: [venta("v30", 30, "COMPLETADA", "PENDIENTE", 459100), venta("v28", 28, "ANULADA", "PAGADO", 0)],
            total: 2,
          }),
        } as Response)
      }
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  function renderList() {
    return render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <VentasList />
      </SWRConfig>
    )
  }

  const filaDe = (numero: string) => screen.getAllByText(numero).map((el) => el.closest("tr")).find(Boolean)!

  it("avisa lo que falta cobrar y el atajo filtra por saldo pendiente", async () => {
    renderList()
    expect(await screen.findByText(/2 ventas tienen saldo por cobrar/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Ver las ventas" }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("cobro=pendiente"))).toBe(true)
    )
    expect(await screen.findByText(/Mostrando ventas con saldo pendiente/)).toBeTruthy()
  })

  it("una anulada muestra un guion en Cobro, no \"Cobrado\"", async () => {
    renderList()
    await waitFor(() => expect(screen.getAllByText("V0028").length).toBeGreaterThan(0))
    const fila = filaDe("V0028")
    expect(within(fila).queryByText("Cobrado")).toBeNull()
    expect(within(fila).getByTitle("Venta anulada")).toBeTruthy()
  })

  it("el admin cobra desde la fila de una venta con saldo", async () => {
    renderList()
    await waitFor(() => expect(screen.getAllByText("V0030").length).toBeGreaterThan(0))
    expect(within(filaDe("V0028")).queryByRole("button", { name: /Cobrar/ })).toBeNull()
    fireEvent.click(within(filaDe("V0030")).getByRole("button", { name: /Cobrar/ }))
    expect(await screen.findByText("formulario de pago")).toBeTruthy()
  })

  it("quien no es admin no ve el botón de cobrar", async () => {
    rol.value = "VENDEDOR"
    renderList()
    await waitFor(() => expect(screen.getAllByText("V0030").length).toBeGreaterThan(0))
    expect(within(filaDe("V0030")).queryByRole("button", { name: /Cobrar/ })).toBeNull()
  })
})

describe("VentasList — búsqueda por producto", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("muestra en la fila qué producto de la venta coincidió", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      const href = String(url)
      if (href.startsWith("/api/ventas?")) {
        const v = { ...venta("v31", 31, "COMPLETADA", "PAGADO", 0), items: [{ descripcion: "Funda", cantidad: 1 }, { descripcion: "MicroSD 32 GB Kingston", cantidad: 2 }] }
        return Promise.resolve({ ok: true, json: async () => ({ data: [v], total: 1 }) } as Response)
      }
      return Promise.resolve({ ok: true, json: async () => ({ cantidad: 0, saldo: 0 }) } as Response)
    }))
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <VentasList />
      </SWRConfig>
    )
    fireEvent.change(screen.getByPlaceholderText(/producto/), { target: { value: "microsd" } })
    expect((await screen.findAllByText("MicroSD 32 GB Kingston")).length).toBeGreaterThan(0)
  })
})

describe("VentasList — atajos de fecha y totales", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("un atajo filtra por fechas y muestra los totales de lo filtrado", async () => {
    rol.value = "ADMIN"
    const fetchMock = vi.fn((url: string) => {
      const href = String(url)
      if (href.startsWith("/api/ventas/totales")) {
        return Promise.resolve({ ok: true, json: async () => ({ cantidad: 34, total: 2180000, cobrado: 1506000, pendiente: 674000, anuladas: 2 }) } as Response)
      }
      if (href.startsWith("/api/ventas/vendedores")) {
        return Promise.resolve({ ok: true, json: async () => ({ vendedores: [] }) } as Response)
      }
      if (href.startsWith("/api/ventas?")) {
        return Promise.resolve({ ok: true, json: async () => ({ data: [], total: 0 }) } as Response)
      }
      return Promise.resolve({ ok: true, json: async () => ({ cantidad: 0, saldo: 0 }) } as Response)
    })
    vi.stubGlobal("fetch", fetchMock)
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <VentasList />
      </SWRConfig>
    )
    // sin filtros no se piden totales
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith("/api/ventas?"))).toBe(true))
    expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith("/api/ventas/totales"))).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: "Este mes" }))
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => /\/api\/ventas\/totales\?.*fechaDesde=\d{4}-\d{2}-01/.test(String(c[0])))).toBe(true)
    )
    expect(await screen.findByText("34 ventas")).toBeTruthy()
    expect(screen.getByText("$2180000")).toBeTruthy()
    expect(screen.getByText("$674000")).toBeTruthy()
    expect(screen.getByText(/2 anuladas \(no suman\)/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Este mes" }).getAttribute("aria-pressed")).toBe("true")
  })
})

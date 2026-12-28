// @vitest-environment jsdom
/** Pantallas que mostraban una falla, o un filtro sin resultados, como si no hubiera nada cargado. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SWRConfig } from "swr"

const { showError, toastError } = vi.hoisted(() => ({ showError: vi.fn(), toastError: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u", role: "ADMIN" } }, status: "authenticated" }) }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => k,
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => d, currency: "ARS", timezone: "America/Argentina/Buenos_Aires" }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn().mockResolvedValue(true), showError, showInfo: vi.fn(), showSuccess: vi.fn() }),
}))
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => ({ offlineFetch: vi.fn(), isOnline: true }) }))
vi.mock("@/hooks/use-telefono-cliente-oculto", () => ({ useTelefonoClienteOculto: () => false }))
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn(), warning: vi.fn(), info: vi.fn() } }))
vi.mock("@/components/ordenes/orden-form", () => ({ OrdenForm: () => null }))
vi.mock("@/components/configuracion/sucursal-whatsapp-card", () => ({ SucursalWhatsAppCard: () => null }))
vi.mock("@/components/export/export-button", () => ({ ExportButton: () => null }))

import { GlobalSearch } from "@/components/shared/global-search"
import { EmailCompose } from "@/components/emails/email-compose"
import { KioskConfigView } from "@/components/kiosco/kiosk-config-view"
import { HistorialCierres } from "@/components/caja/historial-cierres"
import { VentasList } from "@/components/ventas/ventas-list"
import { OrdenesList } from "@/components/ordenes/ordenes-list"
import { FacturacionList } from "@/components/facturacion/facturacion-list"
import { GenerarFacturaModal } from "@/components/facturacion/generar-factura-modal"
import { ResumenIngresos } from "@/components/reportes-avanzados/resumen-ingresos"
import { PerformanceTecnicos } from "@/components/reportes-avanzados/performance-tecnicos"
import { AnalisisInventario } from "@/components/reportes-avanzados/analisis-inventario"
import { TopClientes } from "@/components/reportes-avanzados/top-clientes"
import { NpsSurvey } from "@/components/nps-survey"
import SucursalesPage from "@/app/(dashboard)/configuracion/sucursales/page"

const bien = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const mal = (status = 500) => ({ ok: false, status, json: async () => ({ error: "x" }) })
type Responder = (url: string, init?: RequestInit) => unknown
let fetchMock: ReturnType<typeof vi.fn>
function red(responder: Responder) {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => responder(String(url), init))
  vi.stubGlobal("fetch", fetchMock)
}
const conSwr = (ui: React.ReactElement) => render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>{ui}</SWRConfig>)

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  sessionStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("Ctrl+K", () => {
  const abrirYBuscar = (texto: string) => {
    render(<GlobalSearch navItems={[]} acciones={[]} />)
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    fireEvent.change(screen.getByRole("combobox"), { target: { value: texto } })
  }

  it("si falla la búsqueda lo dice y deja reintentar", async () => {
    let anda = false
    red((url) => (url.startsWith("/api/search") ? (anda ? bien({ clientes: [{ id: "c", nombre: "Ana Paz", telefono: "1", email: null, dni: null }], ordenes: [] }) : mal()) : bien({})))
    abrirYBuscar("ana")
    expect(await screen.findByText(/No pudimos buscar/, {}, { timeout: 2000 })).toBeInTheDocument()
    expect(screen.queryByText(/No encontramos nada/)).not.toBeInTheDocument()
    anda = true
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText("Ana Paz", {}, { timeout: 2000 })).toBeInTheDocument()
    expect(screen.queryByText(/No pudimos buscar/)).not.toBeInTheDocument()
  })

  it("una búsqueda cancelada no apaga el 'Buscando…' de la que sigue", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => new Promise((_ok, no) => {
      init?.signal?.addEventListener("abort", () => no(new DOMException("x", "AbortError")))
    })))
    abrirYBuscar("ana")
    await act(async () => { await vi.advanceTimersByTimeAsync(350) })
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ana p" } })
    await act(async () => { await vi.advanceTimersByTimeAsync(350) })
    expect(screen.getByText(/Buscando clientes y órdenes/)).toBeInTheDocument()
    expect(screen.queryByText(/No encontramos nada/)).not.toBeInTheDocument()
  })
})

describe("Redactar correo", () => {
  const buscar = (texto: string) => {
    render(<EmailCompose />)
    fireEvent.change(screen.getByLabelText("Para"), { target: { value: texto } })
  }

  it("si falla la búsqueda no dice que no hay resultados", async () => {
    red(() => mal())
    buscar("ana")
    expect(await screen.findByText(/No pudimos buscar/, {}, { timeout: 2000 })).toBeInTheDocument()
    expect(screen.queryByText("No se encontraron resultados")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument()
  })

  it("si falla solo una parte, muestra lo que encontró y avisa", async () => {
    red((url) => (url.startsWith("/api/clientes") ? mal() : bien(url.startsWith("/api/tecnicos") ? [{ id: "t", nombre: "Ana Técnica", email: "t@x.com" }] : [])))
    buscar("ana")
    expect(await screen.findByText("Ana Técnica", {}, { timeout: 2000 })).toBeInTheDocument()
    expect(screen.getByText(/Puede faltar alguien/)).toBeInTheDocument()
  })

  it("sin permiso para ver a los vendedores no es una falla", async () => {
    red((url) => (url.startsWith("/api/vendedores") ? mal(403) : bien([])))
    buscar("ana")
    expect(await screen.findByText("No se encontraron resultados", {}, { timeout: 2000 })).toBeInTheDocument()
  })

  it("al cliente sin correo lo muestra, pero no se puede elegir", async () => {
    red((url) => bien(url.startsWith("/api/clientes") ? [{ id: "c", nombre: "Ana Paz", email: null }] : []))
    buscar("ana")
    const fila = (await screen.findByText("Ana Paz", {}, { timeout: 2000 })).closest("button")!
    expect(fila).toBeDisabled()
    expect(fila).toHaveTextContent("Sin correo")
  })

  it("los campos del modo manual tienen su etiqueta", () => {
    red(() => bien([]))
    render(<EmailCompose />)
    fireEvent.click(screen.getByRole("button", { name: /ingresar email manualmente/i }))
    expect(screen.getByLabelText("Email")).toBeInTheDocument()
    expect(screen.getByLabelText("Nombre (opcional)")).toBeInTheDocument()
  })
})

describe("Kiosco", () => {
  it("si no se pueden leer las pantallas no dice que no hay ninguna", async () => {
    red(() => mal())
    render(<KioskConfigView />)
    expect(await screen.findByRole("button", { name: "Reintentar" })).toBeInTheDocument()
    expect(screen.queryByText("No tenés pantallas configuradas")).not.toBeInTheDocument()
  })

  it("crear sin conexión avisa y conserva el nombre", async () => {
    red((_url, init) => { if (init?.method === "POST") throw new TypeError("red"); return bien([]) })
    render(<KioskConfigView />)
    await screen.findByText("No tenés pantallas configuradas")
    const nombre = screen.getByPlaceholderText(/Pantalla del local/)
    fireEvent.change(nombre, { target: { value: "Vidriera" } })
    fireEvent.click(screen.getByRole("button", { name: "Crear" }))
    await waitFor(() => expect(showError).toHaveBeenCalledWith(expect.stringMatching(/conex/i)))
    expect(nombre).toHaveValue("Vidriera")
  })

  it("guardar sin conexión avisa", async () => {
    red((_url, init) => {
      if (init?.method === "PUT") throw new TypeError("red")
      return bien([{ id: "k", name: "Vidriera", token: "t", activo: true, config: {} }])
    })
    render(<KioskConfigView />)
    await screen.findByText("Vidriera")
    fireEvent.click(screen.getByRole("button", { name: /Configurar/ }))
    fireEvent.click(await screen.findByRole("button", { name: /Guardar/ }))
    await waitFor(() => expect(showError).toHaveBeenCalledWith(expect.stringMatching(/conex/i)))
  })
})

describe("filtros sin resultados", () => {
  it("cierres de caja", async () => {
    red(() => bien({ sesiones: [], hayMas: false }))
    conSwr(<HistorialCierres />)
    expect(await screen.findByText("No hay cierres de caja registrados")).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-12-01" } })
    expect(await screen.findByText(/Ningún cierre coincide/)).toBeInTheDocument()
    expect(screen.queryByText("No hay cierres de caja registrados")).not.toBeInTheDocument()
  })

  it("cierres de caja: dice cuando hay más de los que muestra", async () => {
    red(() => bien({ sesiones: [{ id: "s", fecha: "2026-12-01", saldoInicial: 0 }], hayMas: true }))
    conSwr(<HistorialCierres />)
    expect(await screen.findByText(/últimos 50 cierres/)).toBeInTheDocument()
  })

  it("ventas", async () => {
    red((url) => bien(url.startsWith("/api/ventas?") ? { data: [], total: 0 } : {}))
    conSwr(<VentasList />)
    expect((await screen.findAllByText(/No hay ventas registradas/)).length).toBeGreaterThan(0)
    fireEvent.change(screen.getAllByPlaceholderText(/Buscar/)[0], { target: { value: "zzz" } })
    expect((await screen.findAllByText(/Ninguna venta coincide/, {}, { timeout: 2000 })).length).toBe(2)
    expect(screen.queryByText(/No hay ventas registradas/)).not.toBeInTheDocument()
  })

  it("órdenes", async () => {
    red(() => bien({ data: [], total: 0 }))
    conSwr(<OrdenesList />)
    expect((await screen.findAllByText(/No hay órdenes registradas/)).length).toBeGreaterThan(0)
    fireEvent.change(screen.getAllByPlaceholderText(/Buscar/)[0], { target: { value: "zzz" } })
    expect((await screen.findAllByText(/Ninguna orden coincide/, {}, { timeout: 2000 })).length).toBe(2)
    expect(screen.queryByText(/primera orden/)).not.toBeInTheDocument()
  })

  it("remitos por generar", async () => {
    red(() => bien({ ordenes: [{ id: "o", numeroOrden: 1, codigoOrden: "CEL001", clienteNombre: "Ana", dispositivo: "Moto" }], ventas: [] }))
    render(<GenerarFacturaModal open onOpenChange={vi.fn()} onSuccess={vi.fn()} />)
    await screen.findByText(/CEL001/)
    fireEvent.change(screen.getByLabelText("Buscar orden o venta"), { target: { value: "zzz" } })
    expect(screen.getByText(/Ninguna orden coincide/)).toBeInTheDocument()
    expect(screen.queryByText("No hay órdenes sin remito")).not.toBeInTheDocument()
  })

  it("remitos: sin filtro dice que no hay", async () => {
    red(() => bien([]))
    conSwr(<FacturacionList />)
    expect(await screen.findByText("No hay remitos registrados")).toBeInTheDocument()
  })
})

describe("reportes: después de una falla se recuperan", () => {
  it.each([
    ["ingresos", <ResumenIngresos key="r" />],
    ["técnicos", <PerformanceTecnicos key="p" />],
    ["inventario", <AnalisisInventario key="a" />],
    ["clientes", <TopClientes key="t" />],
  ])("%s: ofrece reintentar y vuelve a pedir", async (_n, ui) => {
    red(() => mal())
    render(ui as React.ReactElement)
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it("ingresos: al cambiar de período el error viejo no queda pegado", async () => {
    let anda = false
    red(() => (anda ? bien({ resumen: { totalIngresos: 777, totalServicios: 0, totalVentas: 0, cantidadServicios: 0, cantidadVentas: 0 }, porMetodoPago: [], porMes: [], porDispositivo: [], periodo: { desde: "", hasta: "", meses: 1 } }) : mal()))
    const { rerender } = render(<ResumenIngresos desde="2026-11-01" hasta="2026-11-30" />)
    await screen.findByRole("alert")
    anda = true
    rerender(<ResumenIngresos desde="2026-12-01" hasta="2026-12-31" />)
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument())
    expect((await screen.findAllByText(/\$777/)).length).toBeGreaterThan(0)
  })
})

it("Sucursales: archivar sin conexión lo dice", async () => {
  red((_url, init) => {
    if (init?.method === "DELETE") throw new TypeError("red")
    return bien({ data: [{ id: "s", nombre: "Centro", codigo: null, direccion: null, telefono: null, notas: null, principal: false, activo: true, createdAt: "" }] })
  })
  render(<SucursalesPage />)
  await screen.findByText("Centro")
  fireEvent.click(screen.getByRole("button", { name: /Archivar|Eliminar/ }))
  fireEvent.click(within(await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))).getByRole("button", { name: "Archivar" }))
  await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/conex/i)))
})

it("Encuesta: si la respuesta no se guardó no agradece, y deja mandarla de nuevo", async () => {
  vi.useFakeTimers()
  let anda = false
  red((_url, init) => (init?.method === "POST" ? (anda ? bien({}) : mal()) : bien({ show: true })))
  render(<NpsSurvey />)
  await act(async () => { await vi.advanceTimersByTimeAsync(3100) })
  fireEvent.click(screen.getByRole("button", { name: /^9/ }))
  const enviar = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: /Enviar/ })); await vi.advanceTimersByTimeAsync(10) })
  if (!screen.queryByRole("button", { name: /Enviar/ })) fireEvent.click(screen.getByRole("button", { name: /Siguiente|Continuar/ }))
  await enviar()
  expect(screen.queryByText(/Gracias/i)).not.toBeInTheDocument()
  expect(toastError).toHaveBeenCalled()
  anda = true
  await enviar()
  expect(screen.getByText(/Gracias/i)).toBeInTheDocument()
})

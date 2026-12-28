/**
 * Ficha de la orden: saldo que sale por WhatsApp, errores de carga, diálogo para
 * cancelar, barra del celular y menú "Imprimir".
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { OrdenDetail } from "@/components/ordenes/orden-detail"

const push = vi.fn()
const confirm = vi.fn()
let sessionUser: Record<string, unknown>
let refrescar: () => Promise<void> | void = () => {}
let contextoWhatsApp: any = null
let entrega: any = null

// El mismo objeto en cada render, como en Next: si no, cada render volvería a pedir la orden.
const router = { push, refresh: vi.fn(), replace: vi.fn() }
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: sessionUser } }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    formatDate: () => "11/10/2026",
    currency: "ARS",
    timezone: "America/Argentina/Buenos_Aires",
    pais: "AR",
    ordenFormatoPapel: "A4",
  }),
  useTerminologia: () => (key: string) => key,
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm, alert: vi.fn(), showError: vi.fn() }),
}))
vi.mock("@/hooks/use-visibility-polling", () => ({
  useVisibilityPolling: (fn: () => void) => {
    refrescar = fn
  },
}))
vi.mock("@/components/ordenes/use-etiqueta-size", () => ({
  useEtiquetaSize: () => ({ size: "62x29", ready: true, update: vi.fn() }),
}))
vi.mock("@/components/ordenes/print-label", () => ({
  printDeviceLabel: vi.fn(),
  LABEL_SIZE_OPTIONS: [{ value: "62x29", label: "62 x 29 mm" }],
}))
vi.mock("@/components/ordenes/orden-estado-card", () => ({
  OrdenEstadoCard: ({ onUpdateEstado }: { onUpdateEstado: (e: string) => void }) => (
    <button onClick={() => onUpdateEstado("CANCELADO")}>pasar a cancelado</button>
  ),
}))
vi.mock("@/components/ordenes/orden-tecnico-card", () => ({ OrdenTecnicoCard: () => <div /> }))
vi.mock("@/components/ordenes/orden-costos-card", () => ({ OrdenCostosCard: () => <div /> }))
vi.mock("@/components/ordenes/orden-comision-card", () => ({ OrdenComisionCard: () => <div /> }))
vi.mock("@/components/ordenes/orden-repuestos-tab", () => ({ OrdenRepuestosTab: () => <div /> }))
vi.mock("@/components/ordenes/orden-servicios-tab", () => ({ OrdenServiciosTab: () => <div /> }))
vi.mock("@/components/ordenes/cobrar-orden-dialog", () => ({ CobrarOrdenDialog: () => <div /> }))
vi.mock("@/components/ordenes/confirmar-reparado-dialog", () => ({ ConfirmarReparadoDialog: () => <div /> }))
vi.mock("@/components/ordenes/entrega-dialog", () => ({
  EntregaDialog: (props: any) => {
    entrega = props
    return <div />
  },
}))
vi.mock("@/components/ordenes/whatsapp-dialog", () => ({
  WhatsAppDialog: ({ context }: { context: any }) => {
    contextoWhatsApp = context
    return <div data-testid="whatsapp" />
  },
}))
vi.mock("@/components/ordenes/thermal-print-orden", () => ({
  ThermalPrintOrden: ({ open }: { open?: boolean }) => (open ? <div role="dialog" aria-label="Comprobante térmico" /> : null),
}))
vi.mock("@/components/ordenes/notification-history", () => ({ NotificationHistory: () => <div /> }))
vi.mock("@/components/notas-credito/nota-credito-dialog", () => ({ NotaCreditoDialog: () => <div /> }))
vi.mock("@/components/cotizaciones/cotizacion-list", () => ({ CotizacionList: () => <div /> }))
vi.mock("@/components/garantias/garantia-card", () => ({ GarantiaCard: () => <div /> }))
vi.mock("@/components/fotos/foto-gallery", () => ({ FotoGallery: () => <div /> }))
vi.mock("@/components/checklist/checklist-card", () => ({ ChecklistCard: () => <div /> }))

const BASE = {
  id: "ord-1",
  numeroOrden: 1,
  codigoOrden: "CEL0001",
  estado: "REPARADO",
  dispositivo: "A52",
  tipoDispositivo: "CELULAR",
  problemaReportado: "No carga",
  presupuesto: 100000,
  costoFinal: 100000,
  fechaIngreso: "2026-10-11",
  publicToken: "tok-123",
  // La seña ya está adentro de lo cobrado.
  sena: 30000,
  totalCobrado: 30000,
  descuentoCobro: 0,
  estadoCobro: "PARCIAL",
  metadata: {},
  esPractica: false,
  cliente: { id: "cli-1", nombre: "Ana Pérez", telefono: "3415551234", email: null },
}

let orden: Record<string, unknown> = BASE
let respuestaOrden: () => unknown

beforeEach(() => {
  vi.clearAllMocks()
  orden = BASE
  sessionUser = { id: "u-admin", role: "ADMIN", organizationId: "org-1", name: "Ana" }
  contextoWhatsApp = null
  entrega = null
  respuestaOrden = () => ({ ok: true, status: 200, json: async () => orden })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/ordenes/ord-1") return respuestaOrden()
      if (url.includes("/pdf") || url.includes("/informe")) return { ok: true, status: 200, blob: async () => new Blob(["pdf"]) }
      return { ok: true, status: 200, json: async () => [] }
    })
  )
  vi.stubGlobal("open", vi.fn(() => ({ addEventListener: vi.fn() })))
  window.URL.createObjectURL = vi.fn(() => "blob:test")
})

const fallar = (status: number, body: unknown = { error: "Error" }) => {
  respuestaOrden = () => ({ ok: false, status, json: async () => body })
}

describe("OrdenDetail: el saldo es uno solo", () => {
  it("el mensaje de WhatsApp dice el mismo saldo que la ficha", async () => {
    render(<OrdenDetail ordenId="ord-1" />)
    expect(await screen.findByText("Saldo $70000")).toBeInTheDocument()
    expect(contextoWhatsApp.pago.saldoPendiente).toBe(70000)
  })

  it("el descuento y la nota de crédito también bajan el saldo del mensaje y el de la entrega", async () => {
    orden = { ...BASE, descuentoCobro: 5000, aplicadoNotasCredito: 15000 }
    render(<OrdenDetail ordenId="ord-1" />)
    expect(await screen.findByText("Saldo $50000")).toBeInTheDocument()
    expect(contextoWhatsApp.pago.saldoPendiente).toBe(50000)
    expect(entrega.orden.pendienteCobro).toBe(50000)
  })

  it("a una orden cancelada no se le recuerda un pago", async () => {
    orden = { ...BASE, estado: "CANCELADO" }
    render(<OrdenDetail ordenId="ord-1" />)
    await screen.findByTestId("whatsapp")
    expect(contextoWhatsApp.pago).toBeUndefined()
  })
})

describe("OrdenDetail: errores al cargar", () => {
  it("un error pasajero del refresco no saca a la persona de la orden", async () => {
    render(<OrdenDetail ordenId="ord-1" />)
    await screen.findByText("Saldo $70000")

    fallar(500)
    await act(async () => { await refrescar() })

    expect(push).not.toHaveBeenCalled()
    expect(screen.getByText("Saldo $70000")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(/No pudimos actualizar la orden/)
  })

  it("el aviso se va cuando vuelve a cargar", async () => {
    render(<OrdenDetail ordenId="ord-1" />)
    await screen.findByText("Saldo $70000")
    fallar(500)
    await act(async () => { await refrescar() })

    respuestaOrden = () => ({ ok: true, status: 200, json: async () => orden })
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument())
  })

  it("si la primera carga falla ofrece reintentar, no dice que la orden no existe", async () => {
    fallar(500)
    render(<OrdenDetail ordenId="ord-1" />)
    expect(await screen.findByText("No pudimos cargar la orden")).toBeInTheDocument()
    expect(screen.queryByText("Orden no encontrada")).not.toBeInTheDocument()
    expect(push).not.toHaveBeenCalled()

    respuestaOrden = () => ({ ok: true, status: 200, json: async () => orden })
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText("Saldo $70000")).toBeInTheDocument()
  })

  it.each([404, 403])("un %s sí vuelve a la lista", async (status) => {
    fallar(status)
    render(<OrdenDetail ordenId="ord-1" />)
    await waitFor(() => expect(push).toHaveBeenCalledWith("/ordenes"))
  })
})

describe("OrdenDetail: cancelar la orden", () => {
  it("los botones no dicen los dos lo mismo", async () => {
    confirm.mockResolvedValue(false)
    render(<OrdenDetail ordenId="ord-1" />)
    fireEvent.click((await screen.findAllByRole("button", { name: "pasar a cancelado" }))[0])
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(confirm.mock.calls[0][0]).toMatchObject({ confirmText: "Sí, cancelar la orden", cancelText: "Volver" })
  })
})

describe("OrdenDetail: menú Imprimir", () => {
  async function abrirImprimir() {
    render(<OrdenDetail ordenId="ord-1" />)
    fireEvent.click(await screen.findByRole("button", { name: "Imprimir" }))
    return screen.findByRole("dialog", { name: "Imprimir" })
  }

  it("junta todas las impresiones y no quedan sueltas en el encabezado", async () => {
    render(<OrdenDetail ordenId="ord-1" />)
    await screen.findByRole("button", { name: "Imprimir" })
    expect(screen.queryByRole("button", { name: /PDF|Informe técnico|Etiqueta|Térmic/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Imprimir" }))
    const menu = within(await screen.findByRole("dialog", { name: "Imprimir" }))
    for (const nombre of [/^Imprimir orden/, /^Ver PDF/, /^Ticket térmico/, /^Informe técnico/, /^Etiqueta$/, /^Etiqueta de reparado/]) {
      expect(menu.getByRole("button", { name: nombre })).toBeInTheDocument()
    }
    expect(menu.getByRole("combobox", { name: /Tamaño de hoja/ })).toBeInTheDocument()
    expect(menu.getByRole("combobox", { name: /Tamaño de etiqueta/ })).toBeInTheDocument()
  })

  it("sin reparar no ofrece la etiqueta de reparado", async () => {
    orden = { ...BASE, estado: "RECIBIDO" }
    const menu = within(await abrirImprimir())
    expect(menu.queryByRole("button", { name: /Etiqueta de reparado/ })).not.toBeInTheDocument()
  })

  it("el ticket térmico se abre aunque el menú se cierre", async () => {
    const menu = within(await abrirImprimir())
    fireEvent.click(menu.getByRole("button", { name: /^Ticket térmico/ }))
    expect(await screen.findByRole("dialog", { name: "Comprobante térmico" })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Imprimir" })).not.toBeInTheDocument())
  })
})

/**
 * Órdenes, técnicos, clientes y agenda: un pedido que falla no puede parecer un dato vacío.
 * La cuenta corriente decía "$0" y los formularios, que no había nada cargado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { ReactNode } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "ADMIN" } }, status: "authenticated" }) }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => k,
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    formatDate: (d: string) => d,
    formatDateTime: (d: string) => d,
    timezone: "America/Argentina/Buenos_Aires",
    pais: "AR",
    rubro: "CELULARES",
  }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn(), alert: vi.fn(), showError: vi.fn(), showSuccess: vi.fn() }),
}))
vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("@/components/cotizaciones/cliente-selector", () => ({ ClienteSelector: () => null }))
vi.mock("@/components/vehiculos/vehiculo-selector", () => ({ VehiculoSelector: () => null }))
vi.mock("@/components/vehiculos/cliente-vehiculos", () => ({ ClienteVehiculos: () => null }))
vi.mock("@/components/clientes/cliente-form", () => ({ ClienteForm: () => null }))

import { TecnicosRanking } from "@/components/tecnicos/tecnicos-ranking"
import { TecnicoInsights } from "@/components/tecnicos/tecnico-insights"
import { TecnicoHistorial } from "@/components/tecnicos/tecnico-historial"
import { TecnicoForm } from "@/components/tecnicos/tecnico-form"
import { ReasignarOrdenesDialog } from "@/components/tecnicos/reasignar-ordenes-dialog"
import { VendedorForm } from "@/components/vendedores/vendedor-form"
import { ClienteOrdenesHistorial } from "@/components/clientes/detalle/cliente-ordenes-historial"
import { ClienteCotizaciones } from "@/components/clientes/detalle/cliente-cotizaciones"
import { CuentaCorrientePanel } from "@/components/clientes/detalle/cuenta-corriente-panel"
import { ClienteDetalle } from "@/components/clientes/detalle/cliente-detalle"
import { ReparacionesExpressDialog } from "@/components/clientes/detalle/reparaciones-express-dialog"
import { ClientesSegmentacion } from "@/components/clientes/clientes-segmentacion"
import { DeadlineCalendar } from "@/components/ordenes/deadline-calendar"
import { OrdenServiciosTab } from "@/components/ordenes/orden-servicios-tab"
import { TurnoFormDialog } from "@/components/agenda/turno-form-dialog"

const nada = () => {}
const cliente = { id: "c1", nombre: "Ana", telefono: "1122334455", tipoCliente: "PARTICULAR" } as never
const tecnico = { id: "t1", nombre: "Luis", email: "l@x.com" } as never

const respuesta = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

async function mostrar(ui: ReactNode) {
  await act(async () => {
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>{ui}</SWRConfig>
    )
  })
}

let errores: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  errores = vi.spyOn(console, "error").mockImplementation(nada)
  vi.stubGlobal("fetch", vi.fn(async () => respuesta(500, { error: "Error interno" })))
})
afterEach(() => {
  errores.mockRestore()
  vi.unstubAllGlobals()
})

const PANTALLAS: Array<[string, () => ReactNode]> = [
  ["el ranking", () => <TecnicosRanking />],
  ["las métricas", () => <TecnicoInsights tecnicoId="t1" />],
  ["las órdenes", () => <TecnicoHistorial tecnicoId="t1" />],
  ["las órdenes", () => <ClienteOrdenesHistorial clienteId="c1" />],
  ["los presupuestos", () => <ClienteCotizaciones clienteId="c1" />],
  ["la cuenta corriente", () => <CuentaCorrientePanel cliente={cliente} />],
  ["la segmentación", () => <ClientesSegmentacion open onOpenChange={nada} />],
]

const FORMULARIOS: Array<[string, () => ReactNode, RegExp]> = [
  [
    "los técnicos",
    () => (
      <ReasignarOrdenesDialog
        open
        onOpenChange={nada}
        tecnicoOrigenId="t1"
        tecnicoOrigenNombre="Luis"
        ordenesActivas={2}
      />
    ),
    /No hay otros técnicos/,
  ],
  ["los tipos", () => <TecnicoForm open onOpenChange={nada} tecnico={tecnico} onSuccess={nada} />, /Sin tipos/],
  ["las sucursales", () => <VendedorForm open onOpenChange={nada} onSuccess={nada} />, /Sin sucursales/],
  ["los técnicos", () => <TurnoFormDialog open onClose={nada} onSaved={nada} />, /No hay técnicos/],
  [
    "los tipos",
    () => <ReparacionesExpressDialog cliente={cliente} saldoActual={0} open onOpenChange={nada} onDone={nada} />,
    /No hay tipos/,
  ],
]

describe("una pantalla que no se pudo leer lo dice y deja reintentar", () => {
  it.each(PANTALLAS)("%s", async (que, ui) => {
    await mostrar(ui())
    expect(await screen.findByText(`No pudimos cargar ${que}`)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument()
    expect(
      screen.queryByText(/^(No hay|Sin (órdenes|presupuestos|movimientos)|Cargando|Error al cargar)/)
    ).toBeNull()
    expect(document.body.textContent).not.toMatch(/\$0/)
  })

  it("los compromisos de entrega", async () => {
    await mostrar(<DeadlineCalendar />)
    fireEvent.click(screen.getByRole("button", { name: "Compromisos de entrega" }))
    expect(await screen.findByText("No pudimos cargar los compromisos")).toBeInTheDocument()
  })
})

describe("un formulario avisa qué no pudo cargar", () => {
  it.each(FORMULARIOS)("%s", async (que, ui, vacio) => {
    await mostrar(ui())
    const avisos = await screen.findAllByRole("alert")
    expect(avisos.some((a) => a.textContent?.includes(`No pudimos cargar ${que}`))).toBe(true)
    expect(document.body.textContent).not.toMatch(vacio)
  })

  it("el catálogo de servicios de la orden, y Reintentar lo vuelve a pedir", async () => {
    await mostrar(<OrdenServiciosTab ordenId="o1" servicios={[]} estado="EN_REPARACION" onServiciosChanged={nada} />)
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }))
    expect(await screen.findByText(/No pudimos cargar los servicios/)).toBeInTheDocument()

    vi.stubGlobal("fetch", vi.fn(async () => respuesta(200, { servicios: [] })))
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(screen.queryByText(/No pudimos cargar los servicios/)).toBeNull())
  })
})

describe("ficha del cliente con la cuenta corriente caída", () => {
  it("no dice que no tiene saldo ni órdenes, y Reintentar trae el saldo", async () => {
    const conCuenta = (status: number) =>
      vi.fn(async (url: string) => {
        if (String(url) === "/api/clientes/c1") return respuesta(200, cliente)
        if (String(url).includes("deuda-sucursal")) return respuesta(200, { deudaTotal: 700 })
        if (String(url).includes("/cuenta-corriente")) {
          return respuesta(status, status === 200 ? { saldo: 1500, movimientos: [] } : { error: "Error interno" })
        }
        return respuesta(500, { error: "Error interno" })
      })
    vi.stubGlobal("fetch", conCuenta(500))
    await mostrar(<ClienteDetalle clienteId="c1" />)
    const titulo = await screen.findByText("No pudimos cargar la cuenta corriente")
    expect(screen.getByText("A favor").parentElement).toHaveTextContent("No disponible")
    expect(screen.getByText("# Órdenes").parentElement).not.toHaveTextContent("0")

    vi.stubGlobal("fetch", conCuenta(200))
    fireEvent.click(titulo.closest('[role="alert"]')!.querySelector("button")!)
    await waitFor(() => expect(screen.getByText("A favor").parentElement).toHaveTextContent("$1500"))
  })
})

/**
 * "15.000" son quince mil: con los campos numéricos del navegador se guardaban 15 pesos.
 * Cada pantalla del área se prueba con lo que sale hacia el servidor. Un monto que no se
 * entiende ("1.2.3") no se guarda ni se convierte en 0.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { ReactNode } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"

const sesion = vi.hoisted(() => ({ data: { user: { role: "ADMIN" } }, status: "authenticated" }))
const modal = vi.hoisted(() => ({ confirm: vi.fn(), alert: vi.fn(), showError: vi.fn(), showSuccess: vi.fn() }))
vi.mock("next-auth/react", () => ({ useSession: () => sesion }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => modal }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => (k === "equipo" ? "Equipo" : k),
  useCurrency: () => ({
    formatPrice: (n: number) => `$${n}`,
    formatDate: (d: string) => d,
    timezone: "America/Argentina/Buenos_Aires",
    pais: "AR",
    rubro: "CELULARES",
  }),
}))
vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => null }))
vi.mock("@/components/ordenes/divisa-orden", () => ({
  AvisoConversion: () => null,
  DetalleLineaDivisa: () => null,
  motivoBloqueoDivisa: () => null,
  useCotizacionLineaNueva: () => ({ habilitada: false, monedaExtranjera: null, tipoCambio: null, unidad: 1 }),
}))

import { OrdenCostosCard } from "@/components/ordenes/orden-costos-card"
import { OrdenRepuestosTab } from "@/components/ordenes/orden-repuestos-tab"
import { OrdenServiciosTab } from "@/components/ordenes/orden-servicios-tab"
import { ConfirmarReparadoDialog } from "@/components/ordenes/confirmar-reparado-dialog"
import { EntregaDialog } from "@/components/ordenes/entrega-dialog"
import { EntregaLoteDialog } from "@/components/ordenes/entrega-lote-dialog"
import { RecepcionDetail } from "@/components/ordenes/recepcion-detail"
import { CuentaCorrientePanel } from "@/components/clientes/detalle/cuenta-corriente-panel"
import { ReparacionesExpressDialog } from "@/components/clientes/detalle/reparaciones-express-dialog"
import { TecnicoForm } from "@/components/tecnicos/tecnico-form"

const nada = () => {}
const cliente = { id: "c1", nombre: "Ana", telefono: "1122334455", tipoCliente: "PARTICULAR" } as never

let envios: Array<{ url: string; body: any }>
let datos: (url: string) => unknown

beforeEach(() => {
  vi.clearAllMocks()
  envios = []
  datos = () => ({})
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") {
        envios.push({ url: String(input), body: JSON.parse(String(init.body ?? "{}")) })
        return { ok: true, status: 200, json: async () => ({}) } as Response
      }
      return { ok: true, status: 200, json: async () => datos(String(input)) } as Response
    })
  )
})
afterEach(() => vi.unstubAllGlobals())

const mostrar = (ui: ReactNode) =>
  act(async () => {
    render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{ui}</SWRConfig>)
  })

const escribir = (campo: HTMLElement, texto: string) => {
  fireEvent.change(campo, { target: { value: texto } })
  fireEvent.blur(campo)
}
const tocar = (nombre: string | RegExp) => fireEvent.click(screen.getByRole("button", { name: nombre }))

describe("tarjeta de costos (se guarda sola al salir del campo)", () => {
  const tarjeta = (props: Partial<Parameters<typeof OrdenCostosCard>[0]> = {}) => {
    const onUpdateField = vi.fn()
    render(
      <OrdenCostosCard ordenId="o1" presupuesto={null} costoFinal={null} sena={0} estado="EN_REPARACION" onUpdateField={onUpdateField} {...props} />
    )
    return onUpdateField
  }

  it("guarda el precio final con el punto de miles", () => {
    const guardar = tarjeta()
    escribir(screen.getByLabelText("Costo final"), "15.000")
    expect(guardar).toHaveBeenCalledExactlyOnceWith("costoFinal", 15000)
  })

  it("guarda el presupuesto con decimales", () => {
    const guardar = tarjeta({ estado: "RECIBIDO" })
    escribir(screen.getByLabelText("Presupuesto"), "1.234,50")
    expect(guardar).toHaveBeenCalledExactlyOnceWith("presupuesto", 1234.5)
  })

  it("un monto que no se entiende no se guarda y se avisa", () => {
    const guardar = tarjeta({ costoFinal: 9000 })
    escribir(screen.getByLabelText("Costo final"), "1.2.3")
    expect(guardar).not.toHaveBeenCalled()
    expect(screen.getByRole("alert")).toHaveTextContent(/no se guardó/i)
  })

  it("salir sin cambiar nada no guarda; vaciarlo, sí lo borra", () => {
    const guardar = tarjeta({ costoFinal: 9000 })
    const campo = screen.getByLabelText("Costo final")
    fireEvent.blur(campo)
    expect(guardar).not.toHaveBeenCalled()
    escribir(campo, "")
    expect(guardar).toHaveBeenCalledExactlyOnceWith("costoFinal", null)
  })
})

describe("repuestos y servicios de la orden", () => {
  it("repuesto manual: costo y precio de venta", async () => {
    await mostrar(
      <OrdenRepuestosTab ordenId="o1" repuestos={[]} ordenEstado="EN_REPARACION" mostrarCostos puedeCambiarPrecio onRepuestosChanged={nada} />
    )
    tocar("Agregar")
    tocar("Manual")
    fireEvent.change(screen.getByLabelText("Nombre del repuesto"), { target: { value: "Pantalla" } })
    escribir(screen.getByLabelText("Costo unitario"), "15.000")
    escribir(screen.getByLabelText("Precio de venta"), "22.500,50")
    expect(screen.getByLabelText("Ganancia sobre el costo (%)")).toHaveValue(50)
    fireEvent.click(screen.getAllByRole("button", { name: "Agregar" }).at(-1)!)
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body).toMatchObject({ precioUnitario: 15000, precioVentaUnitario: 22500.5 })
  })

  it("un precio que no se entiende frena el alta en vez de cobrar el costo", async () => {
    await mostrar(
      <OrdenRepuestosTab ordenId="o1" repuestos={[]} ordenEstado="EN_REPARACION" mostrarCostos puedeCambiarPrecio onRepuestosChanged={nada} />
    )
    tocar("Agregar")
    tocar("Manual")
    fireEvent.change(screen.getByLabelText("Nombre del repuesto"), { target: { value: "Pantalla" } })
    escribir(screen.getByLabelText("Costo unitario"), "15.000")
    escribir(screen.getByLabelText("Precio de venta"), "1.2.3")
    fireEvent.click(screen.getAllByRole("button", { name: "Agregar" }).at(-1)!)
    await waitFor(() => expect(modal.alert).toHaveBeenCalled())
    expect(envios).toHaveLength(0)
  })

  it("si se corta la conexión al agregarlo, avisa en vez de no decir nada", async () => {
    await mostrar(
      <OrdenRepuestosTab ordenId="o1" repuestos={[]} ordenEstado="EN_REPARACION" mostrarCostos puedeCambiarPrecio onRepuestosChanged={nada} />
    )
    tocar("Agregar")
    tocar("Manual")
    fireEvent.change(screen.getByLabelText("Nombre del repuesto"), { target: { value: "Pantalla" } })
    escribir(screen.getByLabelText("Costo unitario"), "15.000")
    vi.mocked(fetch).mockRejectedValue(new TypeError("Failed to fetch"))
    fireEvent.click(screen.getAllByRole("button", { name: "Agregar" }).at(-1)!)
    await waitFor(() =>
      expect(modal.alert).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringMatching(/se cortó la conexión/i) }))
    )
  })

  it("servicio manual", async () => {
    await mostrar(<OrdenServiciosTab ordenId="o1" servicios={[]} estado="EN_REPARACION" costoFinal={null} presupuesto={null} totalCobrado={0} onServiciosChanged={nada} />)
    tocar("Agregar")
    tocar("Manual")
    fireEvent.change(screen.getByLabelText("Nombre del servicio"), { target: { value: "Limpieza" } })
    escribir(screen.getByLabelText("Precio"), "8.500")
    fireEvent.click(screen.getAllByRole("button", { name: "Agregar" }).at(-1)!)
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body).toMatchObject({ precioUnitario: 8500 })
  })
})

describe("cierre y entrega", () => {
  it("marcar como reparado", async () => {
    await mostrar(
      <ConfirmarReparadoDialog
        open
        onOpenChange={nada}
        orden={{ id: "o1", numeroOrden: 1, dispositivo: "A52" } as never}
        onSuccess={nada}
      />
    )
    fireEvent.click(screen.getByRole("checkbox"))
    escribir(screen.getByLabelText("Costo final del arreglo"), "15.000")
    tocar("Marcar como reparado")
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body.costoFinal).toBe(15000)
  })

  const entrega = () =>
    mostrar(
      <EntregaDialog
        open
        onClose={nada}
        onSuccess={nada}
        encargadoNombre="Luis"
        orden={{ id: "o1", numeroOrden: 1, dispositivo: "A52", costoFinal: 9000, cliente: { nombre: "Ana", telefono: "" } } as never}
      />
    )

  it("entregar la orden", async () => {
    await entrega()
    escribir(screen.getByLabelText("Total a cobrar"), "15.000")
    tocar("Confirmar entrega")
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body.totalACobrar).toBe(15000)
  })

  it("no entrega con un total que no se entiende", async () => {
    await entrega()
    escribir(screen.getByLabelText("Total a cobrar"), "1.2.3")
    tocar("Confirmar entrega")
    expect(await screen.findByRole("alert")).toHaveTextContent(/total a cobrar/i)
    expect(envios).toHaveLength(0)
  })

  const lote = () =>
    mostrar(
      <EntregaLoteDialog
        open
        onClose={nada}
        onSuccess={nada}
        recepcionId="r1"
        ordenes={[{ id: "o1", numeroOrden: 7, dispositivo: "A52", costoFinal: 9000, presupuesto: null }]}
        descuentoTipo={null}
        descuentoValor={null}
      />
    )

  it("entregar un lote", async () => {
    await lote()
    escribir(screen.getByLabelText("Costo final #7"), "15.000")
    fireEvent.click(screen.getByLabelText("Efectivo"))
    tocar("Confirmar entrega")
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body.ordenes).toEqual([{ id: "o1", costoFinal: 15000 }])
  })

  it("no entrega el lote en $0 por un costo que no se entiende", async () => {
    await lote()
    escribir(screen.getByLabelText("Costo final #7"), "1.2.3")
    fireEvent.click(screen.getByLabelText("Efectivo"))
    expect(screen.getByRole("button", { name: "Confirmar entrega" })).toBeDisabled()
  })

  it("descuento del lote en monto", async () => {
    datos = () => ({
      recepcion: { id: "r1", codigo: "REC-1", clienteNombre: "Ana", descuentoTipo: "monto", descuentoValor: 500, createdAt: "2026-12-01" },
      ordenes: [],
      totales: { subtotal: 20000, totalLote: 19500, entregadas: 0, pendientes: 1 },
    })
    await mostrar(<RecepcionDetail recepcionId="r1" />)
    const campo = await screen.findByLabelText("Descuento")
    expect(campo).toHaveValue("500")
    escribir(campo, "1.500")
    tocar("Guardar")
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body).toEqual({ descuentoTipo: "monto", descuentoValor: 1500 })
  })
})

describe("clientes y técnicos", () => {
  it("depósito a cuenta", async () => {
    datos = () => ({ saldo: 0, movimientos: [] })
    await mostrar(<CuentaCorrientePanel cliente={cliente} />)
    tocar(/Registrar depósito a cuenta/)
    escribir(screen.getByLabelText("Monto *"), "15.000")
    tocar("Registrar depósito")
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body.monto).toBe(15000)
  })

  it("reparaciones cargadas a la cuenta", async () => {
    datos = () => [{ codigo: "CELULAR", nombre: "Celular" }]
    await mostrar(<ReparacionesExpressDialog cliente={cliente} saldoActual={0} open onOpenChange={nada} onDone={nada} />)
    fireEvent.change(screen.getByLabelText("Equipo"), { target: { value: "A52" } })
    fireEvent.change(screen.getByLabelText("Trabajo realizado"), { target: { value: "Pantalla" } })
    escribir(screen.getByLabelText("Precio"), "15.000")
    expect(screen.getByText("Total a cargar:")).toHaveTextContent("$15000")
    tocar("Cargar a cuenta corriente")
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body.reparaciones[0].precio).toBe(15000)
  })

  it("costo por hora del técnico", async () => {
    datos = (url) => (url.includes("sucursales") ? { data: [] } : [])
    const tecnico = { id: "t1", nombre: "Luis", email: "l@x.com", costoHora: 900 } as never
    await mostrar(<TecnicoForm open onOpenChange={nada} tecnico={tecnico} onSuccess={nada} />)
    escribir(screen.getByLabelText("Costo por hora"), "1.500")
    tocar("Guardar cambios")
    await waitFor(() => expect(envios).toHaveLength(1))
    expect(envios[0].body.costoHora).toBe(1500)
  })
})

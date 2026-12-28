import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act, within } from "@testing-library/react"
import { SWRConfig } from "swr"
import { ModalProvider } from "@/contexts/modal-context"
import { RUBROS } from "@/lib/rubros"

const estado = vi.hoisted(() => ({ tipos: [] as unknown[], role: "ADMIN", creada: null as any, avisos: [] as string[] }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1", role: estado.role } } }),
}))
vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => <div data-testid="signature-pad" /> }))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({ tipos: estado.tipos, loading: false, error: null, refetch: vi.fn() }),
}))
vi.mock("@/components/ordenes/orden-creada-modal", () => ({
  OrdenCreadaModal: ({ orden }: { orden: unknown }) => { estado.creada = orden; return null },
}))
vi.mock("@/components/shared/aviso-para-leer", () => ({
  avisoParaLeer: (...a: string[]) => { estado.avisos.push(...a) },
}))

const DRAFT_KEY = "draft:v3:orden-form:org-1:user-1:new"
const MANTENIMIENTO = { id: "srv-1", nombre: "Mantenimiento mensual", precio: 25000, moneda: null, variantes: [] }
const PANTALLA = {
  id: "srv-2", nombre: "Cambio de pantalla", precio: 50000, moneda: null,
  variantes: [{ nombre: "iPhone 11", precio: 60000 }, { nombre: "iPhone 12", precio: 85000 }],
}
const EN_USD = { id: "srv-3", nombre: "Licencia", precio: 10, moneda: "USD", variantes: [] }

function borrador(tipo: string, form: Record<string, unknown>, data: Record<string, unknown>, cliente: Record<string, unknown>) {
  return JSON.stringify({
    version: 3,
    savedAt: Date.now(),
    data: {
      form: {
        clienteId: "cli-1", dispositivo: "iPhone 12", tipoDispositivo: tipo, marca: "Apple", color: "", imei: "",
        problemaReportado: "Mantenimiento", accesorios: "", telefonoContacto: "", fechaPrometida: "", observaciones: "", notasInternas: "",
        ...form,
      },
      selectedClienteObj: { id: "cli-1", nombre: "Juan", telefono: "1122334455", tipoCliente: "PARTICULAR", ...cliente },
      accesoriosSeleccionados: [], otroAccesorio: "", camposExtraValues: {}, metodoPagoSena: "EFECTIVO",
      selectedSectorId: "", selectedTecnicoId: "", selectedRecibidoPorId: "",
      checklistValores: {}, checklistTemplateId: null, checklistNotas: "",
      ...data,
    },
  })
}

async function settle(ms = 2000) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

interface Opciones {
  form?: Record<string, unknown>
  data?: Record<string, unknown>
  cliente?: Record<string, unknown>
  catalogo?: unknown[] | "falla"
  respuesta?: Record<string, unknown>
}

async function abrir({ form = {}, data = {}, cliente = {}, catalogo = [MANTENIMIENTO, PANTALLA], respuesta = {} }: Opciones = {}) {
  const tipo = RUBROS[0].tipos[0]
  estado.tipos = [{ id: "tipo-x", ...tipo }]
  let actual = catalogo
  const fetchSpy = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input)
    if (url === "/api/servicios") {
      return Promise.resolve(
        actual === "falla"
          ? ({ ok: false, status: 500, json: async () => ({ error: "Error al obtener servicios" }) } as Response)
          : ({ ok: true, status: 200, json: async () => ({ servicios: actual }) } as Response),
      )
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => (url === "/api/ordenes" ? { id: "ord-1", numeroOrden: 1, ...respuesta } : []),
    } as Response)
  })
  vi.stubGlobal("fetch", fetchSpy)
  window.localStorage.setItem(DRAFT_KEY, borrador(tipo.codigo, form, data, cliente))
  const { OrdenForm } = await import("@/components/ordenes/orden-form")
  const { unmount } = render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <ModalProvider><OrdenForm onClose={vi.fn()} onSuccess={vi.fn()} /></ModalProvider>
    </SWRConfig>,
  )
  await settle()
  return { fetchSpy, unmount, repararCatalogo: (c: unknown[]) => { actual = c } }
}

const tocar = async (nombre: string | RegExp) => { fireEvent.click(screen.getByRole("button", { name: nombre })); await settle() }
const alPaso2 = () => tocar("Agregar detalles")
async function agregar(nombre: RegExp) {
  await tocar("Agregar servicio")
  await tocar(nombre)
}
const presupuesto = () => (screen.getByLabelText("Presupuesto (opcional)") as HTMLInputElement).value
const guardado = () => JSON.parse(window.localStorage.getItem(DRAFT_KEY)!).data
async function crear(fetchSpy: ReturnType<typeof vi.fn>) {
  await tocar("Siguiente")
  await tocar("Crear orden")
  const alta = fetchSpy.mock.calls.find((c) => String(c[0]) === "/api/ordenes") as unknown as [string, RequestInit]
  return JSON.parse(String(alta[1].body))
}

describe("OrdenForm: elegir servicios de la lista", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    window.localStorage.clear()
    Object.assign(estado, { role: "ADMIN", creada: null, avisos: [] })
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it("el servicio elegido completa el presupuesto y viaja con la orden", async () => {
    const { fetchSpy } = await abrir()
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    expect(presupuesto()).toBe("25000")
    const body = await crear(fetchSpy)
    expect(body.servicios).toEqual([{ servicioId: "srv-1", cantidad: 1, precioUnitario: 25000 }])
    expect(body.presupuesto).toBe(25000)
    // El ticket detalla de qué es el monto.
    expect(estado.creada.servicios).toEqual([{ nombre: "Mantenimiento mensual", cantidad: 1 }])
    expect(estado.avisos).toEqual([])
  })

  it("cambiar la cantidad, el precio o quitar el servicio mueve el presupuesto", async () => {
    await abrir()
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    fireEvent.change(screen.getByLabelText("Cantidad"), { target: { value: "2" } }); await settle()
    expect(presupuesto()).toBe("50000")
    fireEvent.change(screen.getByLabelText("Precio"), { target: { value: "20.000" } }); await settle()
    expect(presupuesto()).toBe("40000")
    await tocar("Quitar Mantenimiento mensual")
    expect(presupuesto()).toBe("")
  })

  it("el mismo servicio dos veces: al quitar uno, el otro conserva su cantidad", async () => {
    await abrir()
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    await agregar(/^Mantenimiento mensual/)
    fireEvent.change(screen.getAllByLabelText("Cantidad")[1], { target: { value: "3" } }); await settle()
    fireEvent.click(screen.getAllByRole("button", { name: "Quitar Mantenimiento mensual" })[0]); await settle()
    expect(screen.getByLabelText("Cantidad")).toHaveValue(3)
    expect(presupuesto()).toBe("75000")
  })

  it("la cantidad se puede vaciar para reescribirla", async () => {
    await abrir()
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    const cantidad = screen.getByLabelText("Cantidad")
    fireEvent.change(cantidad, { target: { value: "" } })
    expect(cantidad).toHaveValue(null)
    fireEvent.blur(cantidad); await settle()
    expect(cantidad).toHaveValue(1)
  })

  it("con un precio que no se entiende, al salir del campo vuelve el último válido", async () => {
    await abrir()
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    const precio = screen.getByLabelText("Precio")
    fireEvent.change(precio, { target: { value: "1.2.3" } })
    fireEvent.blur(precio); await settle()
    expect(screen.getByLabelText("Precio")).toHaveValue("25.000")
    expect(presupuesto()).toBe("25000")
  })

  it("elige solo el precio del modelo que coincide con el equipo", async () => {
    const { fetchSpy } = await abrir()
    await alPaso2()
    await agregar(/^Cambio de pantalla/)
    expect(presupuesto()).toBe("85000")
    expect((await crear(fetchSpy)).servicios).toEqual([{ servicioId: "srv-2", cantidad: 1, variante: "iPhone 12", precioUnitario: 85000 }])
  })

  it("un presupuesto escrito a mano no se pisa: ofrece usar la suma", async () => {
    await abrir({ form: { presupuesto: 30000 } })
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    expect(presupuesto()).toBe("30000")
    await tocar(/^Usar .* como presupuesto$/)
    expect(presupuesto()).toBe("25000")
    expect(screen.queryByRole("button", { name: /^Usar .* como presupuesto$/ })).not.toBeInTheDocument()
  })

  it("cliente mayorista: el servicio entra con el descuento y no se ofrece aplicarlo dos veces", async () => {
    await abrir({ cliente: { tipoPrecio: "MAYORISTA", descuentoPct: 10 } })
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    expect(presupuesto()).toBe("22500")
    expect(screen.queryByRole("button", { name: /^Usar .* como presupuesto$/ })).not.toBeInTheDocument()
  })

  it("el buscador filtra la lista", async () => {
    const muchos = Array.from({ length: 12 }, (_, i) => ({ ...MANTENIMIENTO, id: `s${i}`, nombre: `Servicio ${i}` }))
    await abrir({ catalogo: [...muchos, PANTALLA] })
    await alPaso2()
    await tocar("Agregar servicio")
    fireEvent.change(screen.getByLabelText("Buscar servicio"), { target: { value: "pantalla" } }); await settle()
    const lista = screen.getByRole("list", { name: "Servicios de tu lista" })
    expect(within(lista).getAllByRole("button")).toHaveLength(1)
  })

  it("Enter en los campos de un servicio no envía el formulario ni cambia de paso", async () => {
    await abrir()
    await alPaso2()
    await agregar(/^Cambio de pantalla/)
    await tocar("Cambiar")
    // fireEvent devuelve false si alguien frenó el Enter, que es lo que evita el envío.
    expect(fireEvent.keyDown(screen.getByLabelText("Buscar variante"), { key: "Enter" })).toBe(false)
    expect(fireEvent.keyDown(screen.getByLabelText("Precio"), { key: "Enter" })).toBe(false)
  })

  it("el borrador guarda los servicios y los repone", async () => {
    const primera = await abrir()
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    const { servicios, form } = guardado()
    expect(servicios).toHaveLength(1)
    primera.unmount()
    const { fetchSpy } = await abrir({ data: { servicios }, form: { presupuesto: form.presupuesto } })
    await alPaso2()
    expect(screen.getByLabelText("Cantidad")).toHaveValue(1)
    expect((await crear(fetchSpy)).servicios).toHaveLength(1)
  })

  it("un técnico no ve la opción, y nada que haya quedado se manda", async () => {
    estado.role = "TECNICO"
    const { fetchSpy } = await abrir({
      data: { servicios: [{ servicioId: "srv-1", nombre: "X", precio: 1, moneda: null, variantes: [], variante: "auto", cantidad: 1, precioManual: null }] },
    })
    await alPaso2()
    expect(screen.queryByRole("button", { name: "Agregar servicio" })).not.toBeInTheDocument()
    expect(await crear(fetchSpy)).not.toHaveProperty("servicios")
  })

  it("si la lista no carga, se avisa, se puede reintentar y la orden se crea igual", async () => {
    const { fetchSpy, repararCatalogo } = await abrir({ catalogo: "falla" })
    await alPaso2()
    await tocar("Agregar servicio")
    expect(screen.getByText(/No pudimos cargar los servicios/)).toBeInTheDocument()
    repararCatalogo([MANTENIMIENTO])
    await tocar("Reintentar")
    expect(screen.getByRole("button", { name: /^Mantenimiento mensual/ })).toBeInTheDocument()
    expect(await crear(fetchSpy)).not.toHaveProperty("servicios")
  })

  it("sin servicios cargados dice dónde se cargan", async () => {
    await abrir({ catalogo: [] })
    await alPaso2()
    await tocar("Agregar servicio")
    expect(screen.getByText(/Todavía no cargaste servicios/)).toBeInTheDocument()
  })

  it("un servicio en dólares sin cotización no se agrega y explica por qué", async () => {
    await abrir({ catalogo: [EN_USD] })
    await alPaso2()
    await agregar(/^Licencia/)
    expect(screen.queryByLabelText("Cantidad")).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(/Licencia/)
  })

  it("si el servidor no pudo cargar uno, dice cuál", async () => {
    const { fetchSpy } = await abrir({ respuesta: { serviciosNoGuardados: [1] } })
    await alPaso2()
    await agregar(/^Mantenimiento mensual/)
    await agregar(/^Cambio de pantalla/)
    await crear(fetchSpy)
    expect(estado.avisos.join(" ")).toMatch(/Cambio de pantalla – iPhone 12/)
    expect(estado.avisos.join(" ")).not.toMatch(/Mantenimiento mensual/)
    expect(estado.creada.servicios).toEqual([{ nombre: "Mantenimiento mensual", cantidad: 1 }])
  })
})

import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { DecidirReclamoDialog } from "@/components/garantias/decidir-reclamo-dialog"
import { RegistrarReclamoDialog } from "@/components/garantias/registrar-reclamo-dialog"

const EVIDENCIA = {
  reclamo: { id: "r1", estado: "PENDIENTE", descripcion: "No enciende", causa: "FALLA_NUEVA", fecha: "2026-12-14T10:00:00Z" },
  garantia: { origen: "VENTA", alcance: null, exclusiones: [], diaVencimiento: "2027-01-10" },
  avisos: [],
  fotosReclamo: [],
  ordenOriginal: null,
  venta: { id: "v1", numero: 12, fecha: "2026-12-01T12:00:00Z", producto: "Auriculares BT", serie: null },
}
const OPCIONES = {
  unidad: { serieId: null, numeroSerie: null, cantidad: 1 },
  seriesVendidas: [],
  bloqueo: null,
  cambio: { disponible: 3, llevaSerie: false, series: [], motivo: null },
  reintegro: { valor: 1000, aplicadoDeuda: 0, reembolso: 1000, tieneCliente: true },
}
const RESPUESTA = { reclamo: {}, orden: null, avisoCliente: { texto: "Hola Ana", whatsappUrl: "https://wa.me/549" } }

function montar(opciones: unknown, put: () => Response | Promise<Response> = () => new Response(JSON.stringify(RESPUESTA), { status: 200 })) {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") return put()
    if (url.endsWith("/evidencia")) return new Response(JSON.stringify(EVIDENCIA), { status: 200 })
    if (url.endsWith("/opciones"))
      return opciones ? new Response(JSON.stringify(opciones), { status: 200 }) : new Response("{}", { status: 500 })
    return new Response("{}", { status: 404 })
  })
  vi.stubGlobal("fetch", f)
  const onClose = vi.fn()
  render(<DecidirReclamoDialog pendiente={{ reclamoId: "r1", accion: "aceptar", descripcion: "No enciende" }} onClose={onClose} />)
  const puts = () => f.mock.calls.filter(([, i]) => i?.method === "PUT").map(([, i]) => JSON.parse(i!.body as string))
  return { puts, onClose }
}

/** La opción se habilita cuando cargan las opciones. */
async function elegir(nombre: RegExp) {
  await waitFor(() => expect(screen.getByRole("radio", { name: nombre })).toBeEnabled())
  fireEvent.click(screen.getByRole("radio", { name: nombre }))
}

beforeEach(() => vi.clearAllMocks())

describe("resolver un reclamo de venta", () => {
  it("por defecto es un re-ingreso", async () => {
    const { puts, onClose } = montar(OPCIONES)
    await screen.findByText("¿Cómo lo resolvés?")
    fireEvent.click(screen.getByRole("button", { name: "Aceptar y crear re-ingreso" }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(puts()).toEqual([{ accion: "aceptar" }])
  })

  it("reintegro: exige el medio, muestra el monto y un doble clic manda uno solo", async () => {
    let liberar: (r: Response) => void = () => {}
    const { puts, onClose } = montar(OPCIONES, () => new Promise<Response>((r) => (liberar = r)))
    await elegir(/^Reintegro/)
    const boton = screen.getByRole("button", { name: "Aceptar y reintegrar" })
    expect(boton).toBeDisabled()
    expect(screen.getByText("Le devolvés").parentElement).toHaveTextContent(/1\.000/)
    fireEvent.change(screen.getByLabelText("¿Cómo se la devolvés?"), { target: { value: "EFECTIVO" } })
    expect(boton).toBeEnabled()
    fireEvent.click(boton)
    fireEvent.click(boton)
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect(puts()[0]).toEqual({ accion: "aceptar", resolucion: { tipo: "REINTEGRO", metodoReembolso: "EFECTIVO" } })
    liberar(new Response(JSON.stringify(RESPUESTA), { status: 200 }))
    expect(await screen.findByText("Reintegro registrado")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Avisarle por WhatsApp/ })).toHaveAttribute("href", "https://wa.me/549")
    expect(onClose).not.toHaveBeenCalled()
  })

  it("sin cliente no ofrece saldo a favor; si solo baja la deuda no pide medio", async () => {
    montar({ ...OPCIONES, reintegro: { valor: 1000, aplicadoDeuda: 1000, reembolso: 0, tieneCliente: false } })
    await elegir(/^Reintegro/)
    expect(screen.queryByLabelText("¿Cómo se la devolvés?")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Aceptar y reintegrar" })).toBeEnabled()
  })

  it("cambio con series: pide la que falló y la que se entrega", async () => {
    const { puts } = montar({
      ...OPCIONES,
      seriesVendidas: [{ id: "s1", numero: "SN-1" }],
      cambio: { disponible: 1, llevaSerie: true, series: [{ id: "s9", numero: "SN-9" }], motivo: null },
    })
    await elegir(/^Cambio/)
    const boton = screen.getByRole("button", { name: "Aceptar y entregar el cambio" })
    fireEvent.change(screen.getByLabelText("Unidad que falló"), { target: { value: "s1" } })
    expect(boton).toBeDisabled()
    fireEvent.change(screen.getByLabelText("Unidad que entregás"), { target: { value: "s9" } })
    fireEvent.click(boton)
    await waitFor(() =>
      expect(puts()).toEqual([{ accion: "aceptar", resolucion: { tipo: "CAMBIO", serieFalladaId: "s1", serieReemplazoId: "s9" } }])
    )
  })

  it("sin stock el cambio queda deshabilitado con el motivo", async () => {
    montar({ ...OPCIONES, cambio: { disponible: 0, llevaSerie: false, series: [], motivo: "No hay stock para el cambio." } })
    expect(await screen.findByText("No hay stock para el cambio.")).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: /^Cambio/ })).toBeDisabled()
  })

  it("si las opciones no cargan, el re-ingreso sigue disponible", async () => {
    montar(null)
    expect(await screen.findAllByText("No pudimos cargar esta opción.")).toHaveLength(2)
    expect(screen.getByRole("button", { name: "Aceptar y crear re-ingreso" })).toBeEnabled()
  })
})

describe("registrar un reclamo de venta con series", () => {
  it("pide la unidad y la manda", async () => {
    const f = vi.fn(async (url: string, _init?: RequestInit) =>
      url.endsWith("/unidades")
        ? new Response(JSON.stringify({ series: [{ id: "s1", numero: "SN-1" }, { id: "s2", numero: "SN-2" }], disponible: 2 }), { status: 200 })
        : new Response(JSON.stringify({ id: "r-1" }), { status: 201 })
    )
    vi.stubGlobal("fetch", f)
    render(<RegistrarReclamoDialog open onOpenChange={() => {}} origen="VENTA" garantiaId="gv1" onRegistrado={() => {}} />)
    const serie = await screen.findByLabelText("¿Qué unidad falló?")
    fireEvent.click(screen.getByRole("radio", { name: /Falla nueva/ }))
    fireEvent.change(screen.getByLabelText("¿Qué problema tiene?"), { target: { value: "No enciende" } })
    expect(screen.getByRole("button", { name: "Registrar reclamo" })).toBeDisabled()
    fireEvent.change(serie, { target: { value: "s2" } })
    fireEvent.click(screen.getByRole("button", { name: "Registrar reclamo" }))
    await waitFor(() => expect(f.mock.calls.some(([, i]) => i?.method === "POST")).toBe(true))
    const post = f.mock.calls.find(([, i]) => i?.method === "POST")!
    expect(JSON.parse(post[1]!.body as string)).toMatchObject({ serieId: "s2", garantiaId: "gv1" })
  })
})

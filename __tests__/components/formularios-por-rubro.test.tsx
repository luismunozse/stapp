/**
 * Los formularios de recepción hablan el idioma de cada rubro.
 *
 * Un taller mecánico llegó a ver "Código de acceso" al cargar una orden porque,
 * sin tipo elegido, el formulario usaba la configuración de electrónica. Esta
 * suite recorre todos los rubros de lib/rubros con cada uno de sus tipos: si
 * vuelve a colarse algo de celulares, falla acá. Un rubro nuevo entra solo.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { RUBROS } from "@/lib/rubros"
import { resolveTerminologia } from "@/lib/terminologia"
import { textosEquipo } from "@/lib/textos-equipo"
import type { RubroPack } from "@/lib/rubros"

const negocio = vi.hoisted(() => ({
  rubro: "generico",
  terminologia: {} as Record<string, string>,
  tipos: [] as any[],
}))

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1", role: "ADMIN" } } }),
}))
vi.mock("@/contexts/currency-context", async (original) => {
  const real = await original<typeof import("@/contexts/currency-context")>()
  return {
    ...real,
    useCurrency: () => ({ ...real.useCurrency(), rubro: negocio.rubro }),
    useTerminologia: () => (k: string) => negocio.terminologia[k] ?? k,
  }
})
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({ tipos: negocio.tipos, loading: false, error: null, refetch: vi.fn() }),
}))
vi.mock("@/components/cotizaciones/cliente-selector", () => ({
  ClienteSelector: ({ onChange }: { onChange: (id: string, c: { id: string; nombre: string }) => void }) => (
    <button type="button" onClick={() => onChange("cli-1", { id: "cli-1", nombre: "Ana" })}>
      Elegir cliente
    </button>
  ),
}))
vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => null }))

const DE_CELULARES = /\b(imei|pin|patr[oó]n|c[oó]digo de acceso|celulares?|dispositivos?|wi-?fi|iphone|sim)\b/gi
/** El teléfono de quien atiende: con él se sacan las fotos, en cualquier rubro. */
const CELULAR_DEL_TALLER = /(desde|con|de) (el|tu|un) celular/gi

/** Todo lo que se lee en la pantalla: textos, ejemplos y nombres accesibles. */
function enPantalla(): string {
  const atributos = [...document.body.querySelectorAll("[placeholder],[aria-label],[title]")].flatMap((el) =>
    ["placeholder", "aria-label", "title"].map((a) => el.getAttribute(a) ?? "")
  )
  const textos = [...document.body.querySelectorAll("*")].flatMap((el) =>
    [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? "")
  )
  return [...textos, ...atributos].filter(Boolean).join(" · ")
}
const deCelulares = () => enPantalla().replace(CELULAR_DEL_TALLER, "").match(DE_CELULARES) ?? []

function usar(pack: Pick<RubroPack, "id" | "terminologia" | "tipos">) {
  negocio.rubro = pack.id
  negocio.terminologia = resolveTerminologia(pack.terminologia)
  negocio.tipos = pack.tipos.map((t) => ({ ...t, id: t.codigo }))
}
const te = () => textosEquipo((k) => negocio.terminologia[k])
const tipoBtn = (nombre: string) => screen.getAllByRole("button", { name: nombre })[0]

async function abrirOrden() {
  const { OrdenForm } = await import("@/components/ordenes/orden-form")
  render(<ModalProvider><OrdenForm onClose={vi.fn()} onSuccess={vi.fn()} /></ModalProvider>)
}
async function abrirRecepcion() {
  const { RecepcionForm } = await import("@/components/ordenes/recepcion-form")
  render(<ModalProvider><RecepcionForm /></ModalProvider>)
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: async () => [] } as Response)))
})

const OTROS = RUBROS.filter((r) => r.id !== "electronica")

describe.each(OTROS.map((r) => [r.id, r] as const))("rubro %s", (_id, pack) => {
  it("la orden nueva no muestra nada de celulares, con ningún tipo ni en ningún paso", async () => {
    usar(pack)
    await abrirOrden()
    expect(deCelulares()).toEqual([])
    expect(screen.getByText(`Tipo de ${te().equipo} *`)).toBeInTheDocument()

    for (const tipo of pack.tipos) {
      fireEvent.click(tipoBtn(tipo.nombre))
      await waitFor(() => expect(tipoBtn(tipo.nombre)).toHaveAttribute("aria-pressed", "true"))
      expect({ tipo: tipo.codigo, vistos: deCelulares() }).toEqual({ tipo: tipo.codigo, vistos: [] })
    }

    fireEvent.click(screen.getByRole("button", { name: "Elegir cliente" }))
    fireEvent.change(screen.getByLabelText(/^Modelo o descripción/), { target: { value: "X" } })
    fireEvent.change(screen.getByPlaceholderText(/^Describí el problema/), { target: { value: "Falla" } })
    fireEvent.click(screen.getByRole("button", { name: "Agregar detalles" }))
    await screen.findByText("Accesorios recibidos")
    expect(deCelulares()).toEqual([])
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }))
    await screen.findByText(`Agregar fotos del estado inicial ${te().del}`)
    expect(deCelulares()).toEqual([])
  }, 30000)

  it("la recepción de varios tampoco", async () => {
    usar(pack)
    await abrirRecepcion()
    expect(deCelulares()).toEqual([])
    expect(screen.getByText(`${te().Equipo} 1`)).toBeInTheDocument()
    for (const tipo of pack.tipos) {
      fireEvent.click(tipoBtn(tipo.nombre))
      await waitFor(() => expect(tipoBtn(tipo.nombre)).toHaveAttribute("aria-pressed", "true"))
      expect({ tipo: tipo.codigo, vistos: deCelulares() }).toEqual({ tipo: tipo.codigo, vistos: [] })
    }
  }, 30000)
})

describe("electrónica", () => {
  const pack = RUBROS.find((r) => r.id === "electronica")!
  const nombreCelular = pack.tipos.find((t) => t.codigo === "CELULAR")!.nombre

  it("pide el IMEI y el código de acceso recién al elegir Celular", async () => {
    usar(pack)
    await abrirOrden()
    expect(screen.queryByText(/IMEI/)).toBeNull()
    expect(screen.queryByText("PIN o patrón de desbloqueo")).toBeNull()

    fireEvent.click(tipoBtn(nombreCelular))
    expect(await screen.findByText("PIN o patrón de desbloqueo")).toBeInTheDocument()
    expect(screen.getAllByText(/IMEI/).length).toBeGreaterThan(0)
  }, 30000)
})

describe("negocio con un solo tipo", () => {
  // Rubro genérico con palabras propias, y en femenino.
  const cortadoras = {
    id: "generico",
    terminologia: { equipo: "Cortadora", equipoPlural: "Cortadoras" },
    tipos: [{ ...RUBROS.find((r) => r.id === "generico")!.tipos[0], codigo: "CORTADORA", nombre: "Cortadora de pasto" }],
  }

  it("la orden nueva lo trae elegido y concuerda en género", async () => {
    usar(cortadoras)
    await abrirOrden()
    await waitFor(() => expect(tipoBtn("Cortadora de pasto")).toHaveAttribute("aria-pressed", "true"))
    expect(screen.getByPlaceholderText("Describí el problema de la cortadora...")).toBeInTheDocument()
    expect(deCelulares()).toEqual([])
  }, 30000)

  it("la recepción lo elige en cada equipo, también en el que se agrega", async () => {
    usar(cortadoras)
    await abrirRecepcion()
    const elegidos = () =>
      screen.getAllByRole("button", { name: "Cortadora de pasto" }).filter((b) => b.getAttribute("aria-pressed") === "true")
    await waitFor(() => expect(elegidos()).toHaveLength(2))
    fireEvent.click(screen.getByRole("button", { name: "Agregar otra cortadora" }))
    await waitFor(() => expect(elegidos()).toHaveLength(3))
  }, 30000)

  it("con varios tipos no elige ninguno", async () => {
    usar(RUBROS.find((r) => r.id === "automotor")!)
    await abrirOrden()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryAllByRole("button", { pressed: true })).toEqual([])
    cleanup()
  }, 30000)
})

it("sin tipos cargados el formulario abre igual y no pide nada de más", async () => {
  usar({ id: "automotor", terminologia: {}, tipos: [] })
  await abrirOrden()
  expect(deCelulares()).toEqual([])
}, 30000)

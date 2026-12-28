/** Página de Presupuestos: un error no se lee como "no hay presupuestos" y no se pisa lo escrito. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { ModalProvider } from "@/contexts/modal-context"

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))
const sesion = vi.hoisted(() => ({ role: "ADMIN" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: sesion.role } } }) }))
vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, formatDate: (d: string) => String(d), pais: "AR", timezone: "America/Argentina/Buenos_Aires", moduloAgenda: true }),
  useTerminologia: () => (k: string) => k,
}))
vi.mock("@/components/agenda/turno-form-dialog", () => ({ TurnoFormDialog: () => null }))
vi.mock("@/components/cotizaciones/cotizacion-form", () => ({
  CONFIRMAR_CERRAR_PRESUPUESTO: { title: "¿Cerrar sin guardar?", description: "", confirmText: "Cerrar sin guardar", cancelText: "Seguir editando", variant: "danger" },
  CotizacionForm: ({ initialData, onCambiosSinGuardar }: any) => (
    <div>
      <p>editando {initialData?.id ?? "nuevo"}</p>
      <button onClick={() => onCambiosSinGuardar(true)}>escribir algo</button>
    </div>
  ),
}))

import CotizacionesPage from "@/app/(dashboard)/cotizaciones/page"

const cot = (id: string, extra: Record<string, unknown> = {}) => ({
  id, numeroCotizacion: `P-${id}`, estado: "BORRADOR", tipo: "ORDEN", total: 1000, subtotal: 1000, iva: 0, createdAt: "2026-12-01",
  publicToken: "tok", clienteTelefono: "351", clienteEmail: null, items: [], ...extra,
})
let respuesta: { ok: boolean; status: number; json: () => Promise<unknown> }

beforeEach(() => {
  sesion.role = "ADMIN"
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal("fetch", vi.fn(async () => respuesta as Response))
})
afterEach(() => vi.unstubAllGlobals())

const montar = (filas: unknown[]) => {
  respuesta = { ok: true, status: 200, json: async () => ({ data: filas, total: filas.length, page: 1, limit: 20, totalPages: 1 }) }
  abrir()
}
const abrir = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
      <ModalProvider><CotizacionesPage /></ModalProvider>
    </SWRConfig>
  )

describe("CotizacionesPage", () => {
  it("si la lista no carga lo dice y deja reintentar", async () => {
    respuesta = { ok: false, status: 500, json: async () => ({ error: "Error" }) }
    abrir()
    expect(await screen.findByText("No pudimos cargar los presupuestos")).toBeInTheDocument()
    expect(screen.queryByText("Todavía no hay presupuestos")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument()
  })

  it("editar otro con cambios sin guardar pregunta antes de reemplazar el formulario", async () => {
    montar([cot("1"), cot("2")])
    const editar = async (n: number) => fireEvent.click((await screen.findAllByRole("button", { name: "Editar" }))[n])
    await editar(0)
    expect(await screen.findByText("editando 1")).toBeInTheDocument()
    fireEvent.click(screen.getByText("escribir algo"))
    await editar(1)
    fireEvent.click(await screen.findByRole("button", { name: "Seguir editando" }))
    expect(screen.getByText("editando 1")).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("button", { name: "Seguir editando" })).not.toBeInTheDocument())
    await editar(1)
    fireEvent.click(await screen.findByRole("button", { name: "Cerrar sin guardar" }))
    expect(await screen.findByText("editando 2")).toBeInTheDocument()
  })

  it("convertir a orden sigue siendo solo del administrador", async () => {
    sesion.role = "TECNICO"
    montar([cot("1", { tipo: "PRESUPUESTO", estado: "ACEPTADA" })])
    fireEvent.click((await screen.findAllByRole("button", { name: /Más acciones de/ }))[0])
    expect(screen.queryByRole("button", { name: /Convertir a orden/ })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Agendar turno/ })).toBeInTheDocument()
  })
})

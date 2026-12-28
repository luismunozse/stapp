/**
 * Con el tope del plan Free el servidor no crea la orden. Antes se abría la ventana de
 * contratar sin decir ni que la orden no se había creado ni cuál era el tope.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act, within } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { RUBROS } from "@/lib/rubros"

const estado = vi.hoisted(() => ({ tipos: [] as unknown[], rol: "ADMIN" }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1", role: estado.rol } } }),
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({ tipos: estado.tipos, loading: false, error: null, refetch: vi.fn() }),
}))
vi.mock("@/components/billing/upgrade-modal", () => ({
  UpgradeModal: ({ open }: { open: boolean }) => (open ? <div>Activar plan Profesional</div> : null),
}))

const DRAFT_KEY = "draft:v3:orden-form:org-1:user-1:new"

function draft(tipo: string) {
  return JSON.stringify({
    version: 3,
    savedAt: Date.now(),
    data: {
      form: {
        clienteId: "cli-1", dispositivo: "Equipo X", tipoDispositivo: tipo, marca: "", color: "", imei: "",
        problemaReportado: "No enciende", accesorios: "", codigoAccesoDispositivo: "", telefonoContacto: "",
        fechaPrometida: "", observaciones: "", notasInternas: "",
      },
      selectedClienteObj: { id: "cli-1", nombre: "Juan", telefono: "1122334455", tipoCliente: "PARTICULAR" },
      accesoriosSeleccionados: [], otroAccesorio: "", camposExtraValues: {}, metodoPagoSena: "EFECTIVO",
      selectedSectorId: "", selectedTecnicoId: "", selectedRecibidoPorId: "",
      checklistValores: {}, checklistTemplateId: null, checklistNotas: "",
    },
  })
}

const settle = (ms = 2000) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

async function crearConTope() {
  const tipo = RUBROS[0].tipos[0]
  estado.tipos = [{ id: "tipo-x", ...tipo }]
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/api/ordenes" && init?.method === "POST") {
      return new Response(
        JSON.stringify({ error: "Llegaste al límite", code: "PLAN_LIMIT_EXCEEDED", limitType: "ordenes", current: 30, limit: 30 }),
        { status: 403 }
      )
    }
    const lista = /tecnicos|operadores|sectores/.test(String(input))
    return new Response(JSON.stringify(lista ? [] : { template: null }), { status: 200 })
  }))
  window.localStorage.setItem(DRAFT_KEY, draft(tipo.codigo))
  const onClose = vi.fn()
  const { OrdenForm } = await import("@/components/ordenes/orden-form")
  render(<ModalProvider><OrdenForm onClose={onClose} onSuccess={vi.fn()} /></ModalProvider>)
  await settle()
  fireEvent.click(screen.getByRole("button", { name: "Crear orden" }))
  await settle()
  return { onClose }
}

describe("OrdenForm: tope de órdenes del plan", () => {
  beforeEach(() => { vi.useFakeTimers(); window.localStorage.clear(); estado.rol = "ADMIN" })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it("dice que la orden no se creó, cuál es el tope y que lo cargado sigue ahí", async () => {
    const { onClose } = await crearConTope()

    const aviso = screen.getByRole("dialog", { name: "La orden no se creó" })
    expect(aviso).toHaveTextContent(/30 órdenes por mes/)
    expect(aviso).toHaveTextContent(/Lo que cargaste sigue acá/)
    expect(screen.queryByText("Activar plan Profesional")).not.toBeInTheDocument()

    fireEvent.click(within(aviso).getByRole("button", { name: "Volver a la orden" }))
    await settle(500)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue("No enciende")).toBeInTheDocument()
    expect(screen.queryByText("Activar plan Profesional")).not.toBeInTheDocument()
  })

  it("el plan es una salida, no el único mensaje", async () => {
    await crearConTope()
    fireEvent.click(screen.getByRole("button", { name: "Ver el plan Profesional" }))
    await settle(500)
    expect(screen.getByText("Activar plan Profesional")).toBeInTheDocument()
  })

  it("a quien no administra le dice con quién hablar, sin ofrecerle contratar", async () => {
    estado.rol = "VENDEDOR"
    await crearConTope()
    expect(screen.getByRole("dialog", { name: "La orden no se creó" })).toHaveTextContent(/administrador/)
    expect(screen.queryByRole("button", { name: "Ver el plan Profesional" })).not.toBeInTheDocument()
  })
})

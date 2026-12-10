/**
 * Auditoría 2026-12-09, hallazgo 3.40: una orden creada sin conexión perdía el
 * checklist de ingreso y la firma. Iban en un segundo pedido que necesita el
 * id de la orden, y una orden encolada todavía no lo tiene.
 *
 * Ahora viajan dentro del pedido que crea la orden: es lo que queda en la cola.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { RUBROS } from "@/lib/rubros"

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1", role: "ADMIN" } } }),
}))
vi.mock("@/components/firma/signature-pad", () => ({
  SignaturePad: ({ onSignatureChange }: { onSignatureChange: (d: string | null, m: string | null) => void }) => (
    <button type="button" onClick={() => onSignatureChange("iVBORw0KGgoFIRMA", "image/png")}>
      firmar
    </button>
  ),
}))

const estado = vi.hoisted(() => ({
  tipos: [] as unknown[],
  offlineFetch: null as unknown as (url: string, init: RequestInit, config: unknown) => Promise<Response>,
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({ tipos: estado.tipos, loading: false, error: null, refetch: vi.fn() }),
}))
vi.mock("@/contexts/offline-context", () => ({
  useOffline: () => ({
    isOnline: true,
    offlineFetch: (url: string, init: RequestInit, config: unknown) => estado.offlineFetch(url, init, config),
  }),
}))

const DRAFT_KEY = "draft:v3:orden-form:org-1:user-1:new"
const TEMPLATE = {
  id: "tpl-1",
  nombre: "Ingreso",
  items: [{ id: "it-1", label: "Pantalla rota", tipo: "boolean" }],
}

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

async function settle(ms = 2000) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

/** Monta el form con un borrador válido, firma y aprieta "Crear orden". */
async function firmarYCrear() {
  const tipo = RUBROS[0].tipos[0]
  estado.tipos = [{ id: "tipo-x", ...tipo }]
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith("/api/checklist-templates/by-device-type")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ template: TEMPLATE }) } as Response)
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as Response)
    })
  )
  window.localStorage.setItem(DRAFT_KEY, draft(tipo.codigo))

  const { OrdenForm } = await import("@/components/ordenes/orden-form")
  render(<ModalProvider><OrdenForm onClose={vi.fn()} onSuccess={vi.fn()} /></ModalProvider>)
  await settle()
  fireEvent.click(screen.getByRole("button", { name: "Agregar detalles" })); await settle()
  fireEvent.click(screen.getByRole("button", { name: "Siguiente" })); await settle()
  fireEvent.click(screen.getByRole("button", { name: "firmar" })); await settle(100)
  fireEvent.click(screen.getByRole("button", { name: "Crear orden" })); await settle()
}

describe("OrdenForm: checklist y firma de una orden sin conexión", () => {
  beforeEach(() => { vi.useFakeTimers(); window.localStorage.clear() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it("sin conexión, el checklist y la firma quedan dentro de la orden encolada", async () => {
    const llamadas: Array<{ url: string; body: any }> = []
    estado.offlineFetch = async (url, init) => {
      llamadas.push({ url, body: JSON.parse(String(init.body)) })
      // Lo que devuelve la cola cuando encola: todavía no hay orden ni id.
      return new Response(JSON.stringify({ _offline: true, tempId: "temp_1" }), { status: 202 })
    }

    await firmarYCrear()

    expect(llamadas).toHaveLength(1)
    expect(llamadas[0].url).toBe("/api/ordenes")
    expect(llamadas[0].body.checklist).toEqual({
      templateId: "tpl-1",
      valores: {},
      firmaCliente: "iVBORw0KGgoFIRMA",
      firmaMime: "image/png",
    })
  })

  it("con conexión, si el servidor ya lo guardó con la orden no lo manda de nuevo", async () => {
    const urls: string[] = []
    estado.offlineFetch = async (url) => {
      urls.push(url)
      return new Response(JSON.stringify({ id: "ord-1", numeroOrden: 1, checklistGuardado: true }), { status: 201 })
    }

    await firmarYCrear()

    expect(urls).toEqual(["/api/ordenes"])
  })

  it("con conexión, si el servidor no pudo guardarlo, lo reintenta por la ruta del checklist", async () => {
    const llamadas: Array<{ url: string; body: any }> = []
    estado.offlineFetch = async (url, init) => {
      llamadas.push({ url, body: JSON.parse(String(init.body)) })
      return new Response(JSON.stringify({ id: "ord-1", numeroOrden: 1, checklistGuardado: false }), { status: 201 })
    }

    await firmarYCrear()

    expect(llamadas.map((l) => l.url)).toEqual(["/api/ordenes", "/api/ordenes/ord-1/checklist"])
    expect(llamadas[1].body.firmaCliente).toBe("iVBORw0KGgoFIRMA")
  })
})

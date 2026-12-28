/**
 * Alta de orden con técnicos, sectores o tipos que no cargaron: se avisa, en vez de esconder
 * el selector o decir que no hay nada creado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

const tipos = vi.hoisted(() => ({
  hook: { tipos: [] as unknown[], loading: false, error: null as string | null, refetch: vi.fn() },
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1", organizationId: "org-1", role: "ADMIN" } } }),
}))
vi.mock("@/hooks/use-tipos-dispositivo", () => ({ useTiposDispositivo: () => tipos.hook }))

const DRAFT_KEY = "draft:v3:orden-form:org-1:user-1:new"
const CELULAR = {
  id: "tipo-1",
  codigo: "CELULAR",
  nombre: "Celular",
  config: { accesorios: [], problemasComunes: [], marcas: [], camposExtra: [] },
}

const borrador = () =>
  JSON.stringify({
    version: 3,
    savedAt: Date.now(),
    data: {
      form: {
        clienteId: "cli-1", dispositivo: "Equipo X", tipoDispositivo: "CELULAR", marca: "", color: "", imei: "",
        problemaReportado: "No enciende", accesorios: "", codigoAccesoDispositivo: "", telefonoContacto: "",
        fechaPrometida: "", observaciones: "", notasInternas: "",
      },
      selectedClienteObj: { id: "cli-1", nombre: "Transportes Sur", telefono: "1122334455", tipoCliente: "EMPRESA" },
      accesoriosSeleccionados: [], otroAccesorio: "", camposExtraValues: {}, metodoPagoSena: "EFECTIVO",
      selectedSectorId: "", selectedTecnicoId: "", selectedRecibidoPorId: "",
      checklistValores: {}, checklistTemplateId: null, checklistNotas: "",
    },
  })

let caido = true
beforeEach(() => {
  caido = true
  tipos.hook = { tipos: [CELULAR], loading: false, error: null, refetch: vi.fn() }
  vi.spyOn(console, "error").mockImplementation(() => {})
  window.localStorage.setItem(DRAFT_KEY, borrador())
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (/tecnicos|operadores|sectores/.test(url)) {
        if (caido) return new Response(JSON.stringify({ error: "Error interno" }), { status: 500 })
        const lista = url.includes("tecnicos") ? [{ id: "t1", nombre: "Luis", activo: true }] : []
        return new Response(JSON.stringify(lista), { status: 200 })
      }
      return new Response(JSON.stringify({ template: null }), { status: 200 })
    })
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

async function abrir() {
  const { OrdenForm } = await import("@/components/ordenes/orden-form")
  render(
    <ModalProvider>
      <OrdenForm onClose={vi.fn()} onSuccess={vi.fn()} />
    </ModalProvider>
  )
  await act(async () => {})
}

const reintentar = (texto: RegExp) =>
  fireEvent.click(screen.getByText(texto).closest('[role="alert"]')!.querySelector("button")!)

describe("OrdenForm: datos que no cargaron", () => {
  it("avisa que faltan los técnicos y, al reintentar, aparece el selector", async () => {
    await abrir()
    fireEvent.click(await screen.findByRole("button", { name: "Agregar detalles" }))
    expect(await screen.findByText(/No pudimos cargar los técnicos/)).toBeInTheDocument()

    caido = false
    reintentar(/No pudimos cargar los técnicos/)
    expect(await screen.findByLabelText(/asignado \(opcional\)/)).toBeInTheDocument()
    expect(screen.queryByText(/No pudimos cargar los técnicos/)).not.toBeInTheDocument()
  })

  it("con los sectores caídos no dice que no hay sectores", async () => {
    await abrir()
    expect(await screen.findByText(/No pudimos cargar los sectores/)).toBeInTheDocument()
    expect(screen.queryByText("No hay sectores creados")).not.toBeInTheDocument()
  })

  it("con los tipos caídos avisa y deja reintentar", async () => {
    tipos.hook = { ...tipos.hook, tipos: [], error: "Error al cargar tipos de dispositivo" }
    await abrir()
    expect(await screen.findByText(/No pudimos cargar los tipos/)).toBeInTheDocument()
    reintentar(/No pudimos cargar los tipos/)
    expect(tipos.hook.refetch).toHaveBeenCalled()
  })
})

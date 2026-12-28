// Cambiar una pregunta existente de obligatoria a opcional desde Configuración > Checklist.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor, fireEvent } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

vi.mock("@/hooks/use-tipos-dispositivo", () => ({
  useTiposDispositivo: () => ({ tipos: [] }),
}))

const mockFetch = vi.fn()
global.fetch = mockFetch as unknown as typeof fetch

const item = (id: string, label: string, requerido: boolean, orden: number) => ({
  id, label, tipo: "BOOLEAN", categoria: "OTRO", opciones: null, orden, requerido,
})

const plantilla = {
  id: "t1",
  nombre: "Checklist de Recepción",
  activo: true,
  items: [item("i1", "Pantalla en buen estado", true, 0), item("i2", "Cargador incluido", false, 1)],
  tipoDispositivoId: null as string | null,
  tipoDispositivo: null,
}

let respuestaPut: () => Promise<unknown>

async function renderEditor(datos: unknown = plantilla) {
  mockFetch.mockImplementation((_url: string, init?: RequestInit) =>
    init?.method === "PUT"
      ? respuestaPut()
      : Promise.resolve({ ok: true, json: async () => [structuredClone(datos)] }),
  )
  const { TemplateEditor } = await import("@/components/checklist/template-editor")
  render(
    <ModalProvider>
      <TemplateEditor />
    </ModalProvider>,
  )
  return screen.findByRole("switch", { name: /pantalla en buen estado.*obligatori/i })
}

describe("TemplateEditor — obligatorio / opcional", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    respuestaPut = () => Promise.resolve({ ok: true, json: async () => ({}) })
  })

  it("muestra el estado de cada pregunta", async () => {
    expect(await renderEditor()).toBeChecked()
    expect(screen.getByRole("switch", { name: /cargador incluido.*obligatori/i })).not.toBeChecked()
  })

  it("apagarlo la guarda como opcional", async () => {
    const interruptor = await renderEditor()
    fireEvent.click(interruptor)
    await waitFor(() => expect(interruptor).not.toBeChecked())
    const put = mockFetch.mock.calls.find(([, init]) => init?.method === "PUT")!
    expect(put[0]).toBe("/api/checklist-templates/t1/items")
    expect(JSON.parse(put[1].body)).toEqual({ itemId: "i1", requerido: false })
  })

  it("si no se pudo guardar vuelve a como estaba y avisa", async () => {
    respuestaPut = () => Promise.resolve({ ok: false, json: async () => ({ error: "Sin permiso" }) })
    const interruptor = await renderEditor()
    fireEvent.click(interruptor)
    expect(await screen.findByText("Sin permiso")).toBeInTheDocument()
    expect(interruptor).toBeChecked()
  })

  it("en la plantilla general aclara dónde frenan las preguntas de fábrica", async () => {
    await renderEditor()
    expect(screen.getAllByText(/solo frena la orden en celulares, tablets y computadoras/i)).toHaveLength(1)
  })

  it("en la plantilla de un tipo no hace falta la aclaración", async () => {
    await renderEditor({ ...plantilla, tipoDispositivoId: "tipo-1", tipoDispositivo: { id: "tipo-1", nombre: "Celular", codigo: "CELULAR" } })
    expect(screen.queryByText(/solo frena la orden/i)).not.toBeInTheDocument()
  })
})

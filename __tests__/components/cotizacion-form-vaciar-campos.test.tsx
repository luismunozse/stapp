// Al editar, vaciar las notas, los términos o el vencimiento no guardaba nada:
// el formulario omitía el campo y para el PUT ausente es "no tocar".
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
  useTerminologia: () => (k: string) => k,
}))
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>{children}</select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
}))
vi.mock("@/components/ui/date-picker", () => ({
  DatePicker: ({ label, value, onChange }: any) => (
    <input type="date" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}))

import { CotizacionForm } from "@/components/cotizaciones/cotizacion-form"

const TIPOS = [
  { id: "t1", codigo: "CELULAR", nombre: "Celular" },
  { id: "t2", codigo: "NOTEBOOK", nombre: "Notebook" },
]
const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
  // La plantilla del checklist no carga.
  if (String(url).includes("checklist-templates")) return { ok: false, json: async () => ({}) } as Response
  return { ok: true, json: async () => (String(url).includes("tipos-dispositivo") ? TIPOS : {}) } as Response
})

beforeEach(() => {
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const item = { id: "i1", descripcion: "Mano de obra", cantidad: 1, precioUnitario: 1000, subtotal: 1000 } as any

const guardar = async () => {
  fireEvent.click(screen.getByRole("button", { name: /Actualizar/ }))
  const put = () => fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")
  await waitFor(() => expect(put()).toBeTruthy())
  return JSON.parse(String(put()![1]!.body))
}

describe("CotizacionForm: vaciar un campo al editar", () => {
  it("manda vacías las notas, los términos y el vencimiento, sin tocar el sector", async () => {
    render(
      <ModalProvider>
        <CotizacionForm
          ordenId="orden-1"
          initialData={{ id: "cot-1", items: [item], notas: "Nota", terminos: "Términos", fechaVencimiento: "2099-01-10", sectorId: "sec-1" }}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </ModalProvider>
    )
    fireEvent.click(screen.getByRole("button", { name: /Detalles y notas/ }))
    fireEvent.change(screen.getByLabelText("Notas"), { target: { value: "" } })
    fireEvent.change(screen.getByLabelText("Términos y condiciones"), { target: { value: "" } })
    fireEvent.change(screen.getByLabelText("Válido hasta"), { target: { value: "" } })

    const body = await guardar()
    expect(body).toMatchObject({ notas: "", terminos: null, fechaVencimiento: null })
    expect(body.sectorId).not.toBeNull()
  })

  const editarPresupuesto = async () => {
    render(
      <ModalProvider>
        <CotizacionForm
          tipo="PRESUPUESTO"
          initialData={{
            id: "cot-1",
            items: [item],
            clienteId: "cli-1",
            equipo: { dispositivo: "A10", tipoDispositivoId: "t1", tipoDispositivo: "CELULAR", marca: "Samsung", modelo: "A10", problemaReportado: "No carga" } as any,
            checklist: { templateId: "tpl-1", tipoDispositivoId: "t1", valores: { a: true } },
          }}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </ModalProvider>
    )
    await screen.findByText("No pudimos cargar el checklist.")
  }

  it("no borra el checklist guardado si la plantilla no cargó", async () => {
    await editarPresupuesto()
    expect((await guardar()).checklist).toEqual({ templateId: "tpl-1", tipoDispositivoId: "t1", valores: { a: true } })
  })

  it("saca el checklist del tipo anterior al cambiar el tipo", async () => {
    await editarPresupuesto()
    fireEvent.change(screen.getByRole("option", { name: "Notebook" }).closest("select")!, { target: { value: "t2" } })
    expect((await guardar()).checklist).toBeNull()
  })
})

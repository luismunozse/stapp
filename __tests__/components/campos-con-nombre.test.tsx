/**
 * Los campos compartidos se nombran solos y la ventana del ticket de soporte es una
 * ventana de verdad (auditoría impeccable 2026-12-27, tanda 5).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react"

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => null }))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm, showError: vi.fn() }) }))

import { DatePicker, DateRangePicker } from "@/components/ui/date-picker"
import { DataTableFilters } from "@/components/ui/data-table"
import { EditableTextField } from "@/components/ui/editable-text-field"
import { TagsInput } from "@/components/catalogo/tags-input"
import { ChecklistForm } from "@/components/checklist/checklist-form"
import { TwoFactorVerify } from "@/components/auth/two-factor-verify"
import { TicketCreateDialog } from "@/components/soporte/ticket-create-dialog"

const pantallaTactil = (si: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: si, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }))

beforeEach(() => {
  vi.clearAllMocks()
  pantallaTactil(false)
})
afterEach(() => vi.unstubAllGlobals())

describe("fechas", () => {
  it("en el celular, el campo vacío dice de qué fecha es", () => {
    pantallaTactil(true)
    render(<DatePicker placeholder="Ingreso desde" value="" />)

    expect(screen.getByLabelText("Ingreso desde")).toHaveAttribute("type", "date")
    expect(screen.getByText("Ingreso desde")).toBeVisible()
  })

  it("con una fecha elegida, el botón sigue diciendo de qué es", () => {
    render(<DatePicker placeholder="Ingreso desde" value="2026-12-28" />)

    expect(screen.getByRole("button", { name: /Ingreso desde.*28 de diciembre de 2026/ })).toBeInTheDocument()
  })

  it("si la pantalla ya le puso su etiqueta, vale esa y no se repite", () => {
    pantallaTactil(true)
    render(
      <>
        <label htmlFor="rma-respuesta">Respondió el</label>
        <DatePicker id="rma-respuesta" placeholder="Hoy" value="" />
      </>
    )

    expect(screen.getByLabelText("Respondió el")).toHaveAccessibleName("Respondió el")
    expect(screen.queryByText("Hoy")).not.toBeInTheDocument()
  })

  it("el rango en el celular distingue desde y hasta", () => {
    pantallaTactil(true)
    render(<DateRangePicker from="" to="" label="Período" id="periodo" />)

    expect(screen.getByLabelText("Período: desde")).toHaveAttribute("type", "date")
    expect(screen.getByLabelText("Período: hasta")).toHaveAttribute("type", "date")
  })
})

it("los filtros de las tablas dicen qué filtran", () => {
  render(
    <DataTableFilters
      filters={[
        { key: "estado", label: "Estado", type: "select", value: "", onChange: vi.fn(), options: [{ value: "A", label: "Activa" }] },
      ]}
    />
  )
  expect(screen.getByRole("combobox", { name: "Estado" })).toBeInTheDocument()
})

it("al editar un texto de la orden, el campo lleva el nombre de su título", () => {
  render(<EditableTextField label={<>Notas <b>internas</b></>} value="x" onSave={async () => true} />)
  fireEvent.click(screen.getByRole("button", { name: /editar/i }))

  expect(screen.getByRole("textbox", { name: "Notas internas" })).toHaveValue("x")
})

it("el campo de etiquetas usa el nombre que le pasan", () => {
  render(<TagsInput label="Etiquetas" value={[]} onChange={vi.fn()} />)
  expect(screen.getByRole("textbox", { name: "Etiquetas" })).toBeInTheDocument()
})

it("en el checklist, Sí y No dicen de qué pregunta son y cuál está elegido", () => {
  render(
    <ChecklistForm
      ordenId="o-1"
      template={{
        id: "t-1",
        nombre: "Recepción",
        items: [
          { id: "i-1", label: "Enciende", tipo: "BOOLEAN", categoria: "FUNCIONAL", opciones: null, orden: 1, requerido: false },
          { id: "i-2", label: "Color", tipo: "SELECT", categoria: "GENERAL", opciones: '["Negro"]', orden: 2, requerido: false },
        ],
      }}
      initialValues={{ "i-1": false }}
      onSuccess={vi.fn()}
      onCancel={vi.fn()}
    />
  )
  const enciende = within(screen.getByRole("group", { name: "Enciende" }))

  expect(enciende.getByRole("button", { name: "No" })).toHaveAttribute("aria-pressed", "true")
  expect(enciende.getByRole("button", { name: "Sí" })).toHaveAttribute("aria-pressed", "false")
  expect(screen.getByRole("combobox", { name: "Color" })).toBeInTheDocument()
})

it("el error del código de ingreso se anuncia", () => {
  render(<TwoFactorVerify onVerified={vi.fn()} onCancel={vi.fn()} externalError="Código inválido" />)
  expect(screen.getByRole("alert")).toHaveTextContent("Código inválido")
})

describe("nuevo ticket de soporte", () => {
  const montar = () => {
    const onClose = vi.fn()
    const onSuccess = vi.fn()
    render(<TicketCreateDialog onClose={onClose} onSuccess={onSuccess} />)
    return { onClose, onSuccess }
  }

  it("es una ventana con título: el foco queda adentro y Escape la cierra", async () => {
    const { onClose } = montar()
    const ventana = screen.getByRole("dialog", { name: "Nuevo ticket de soporte" })
    await waitFor(() => expect(ventana.contains(document.activeElement)).toBe(true))

    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(confirm).not.toHaveBeenCalled()
  })

  it("con algo escrito, pregunta antes de cerrar y no lo pierde si decís que no", async () => {
    confirm.mockResolvedValue(false)
    const { onClose } = montar()
    fireEvent.change(screen.getByLabelText("Asunto *"), { target: { value: "No imprime" } })

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(screen.getByLabelText("Asunto *"), { key: "Escape" })
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))

    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Asunto *")).toHaveValue("No imprime")
  })

  it("si se confirma, se cierra", async () => {
    confirm.mockResolvedValue(true)
    const { onClose } = montar()
    fireEvent.change(screen.getByLabelText("Descripción *"), { target: { value: "algo" } })

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it("si el envío falla, el error se anuncia y lo escrito queda", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "No se pudo crear" }) })))
    const { onSuccess } = montar()
    fireEvent.click(screen.getByRole("button", { name: "Pregunta" }))
    fireEvent.change(screen.getByLabelText("Asunto *"), { target: { value: "No imprime" } })
    fireEvent.change(screen.getByLabelText("Descripción *"), { target: { value: "La hoja sale en blanco" } })
    fireEvent.click(screen.getByRole("button", { name: "Enviar ticket" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo crear")
    expect(screen.getByLabelText("Asunto *")).toHaveValue("No imprime")
    expect(onSuccess).not.toHaveBeenCalled()
  })
})

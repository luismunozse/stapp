/**
 * Retiro sin reparación: el total venía cargado con el precio de la reparación que no se hizo. Si
 * se confirmaba sin mirar, ese precio iba entero a la cuenta corriente del cliente.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { EntregaDialog } from "@/components/ordenes/entrega-dialog"

const confirm = vi.fn()
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
vi.mock("sonner", () => ({ toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/firma/signature-pad", () => ({ SignaturePad: () => null }))

let fetchMock: ReturnType<typeof vi.fn>
const onClose = vi.fn()

function abrir(orden: Record<string, unknown> = {}, esRetiro = true) {
  render(
    <EntregaDialog
      open
      onClose={onClose}
      onSuccess={vi.fn()}
      esRetiro={esRetiro}
      encargadoNombre="Encargado"
      orden={{
        id: "o1",
        numeroOrden: 7,
        dispositivo: "iPhone 12",
        estado: "SIN_REPARACION",
        cliente: { nombre: "Juan", telefono: "123" },
        costoFinal: 80000,
        pendienteCobro: 80000,
        repuestos: [],
        ...orden,
      } as any}
    />,
  )
}

const campo = () => screen.getByLabelText(/a cobrar/i) as HTMLInputElement
const confirmar = () => fireEvent.click(screen.getByRole("button", { name: /confirmar/i }))
const enviado = () => JSON.parse(fetchMock.mock.calls[0][1].body)

describe("EntregaDialog: retiro sin reparación", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    vi.stubGlobal("fetch", fetchMock)
  })

  it("no propone el precio de la reparación que no se hizo", () => {
    abrir()
    expect(campo().value).toBe("")
    expect(screen.getByText(/80\.000/)).toBeInTheDocument()
  })

  it("no deja confirmar sin decir cuánto se cobra", async () => {
    abrir()
    confirmar()
    expect(await screen.findByText(/Poné 0 si no le cobrás nada/, { selector: "[role=alert], [role=alert] *" })).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("con 0 no le queda deuda al cliente", async () => {
    abrir()
    fireEvent.change(campo(), { target: { value: "0" } })
    confirmar()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(enviado().totalACobrar).toBe(0)
  })

  it("cierra sin preguntar si no se cargó nada", async () => {
    abrir()
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(confirm).not.toHaveBeenCalled()
  })

  it("si ya está todo cobrado, conserva el total", async () => {
    abrir({ pendienteCobro: 0 })
    expect(campo().value).not.toBe("")
    confirmar()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(enviado().totalACobrar).toBe(80000)
  })

  it("sin precio cargado se confirma como siempre", async () => {
    abrir({ costoFinal: null, pendienteCobro: 0 })
    confirmar()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(enviado()).not.toHaveProperty("totalACobrar")
  })

  it("la entrega de un equipo reparado sigue trayendo el total", () => {
    abrir({ estado: "REPARADO" }, false)
    expect(campo().value).not.toBe("")
  })
})

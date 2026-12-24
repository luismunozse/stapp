/** Cerrar la entrega (Cancelar, Escape o la X) perdía la firma del cliente sin preguntar. */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const modal = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null }) }))
vi.mock("sonner", () => ({ toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn() } }))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => modal }))
vi.mock("@/components/firma/signature-pad", () => ({
  SignaturePad: ({ onSignatureChange }: { onSignatureChange: (d: string, m: string) => void }) => (
    <button type="button" onClick={() => onSignatureChange("AAAA", "image/png")}>Firmar</button>
  ),
}))

import { EntregaDialog } from "@/components/ordenes/entrega-dialog"
import { EntregaLoteDialog } from "@/components/ordenes/entrega-lote-dialog"

const onClose = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  modal.confirm.mockResolvedValue(false)
})

const cancelar = () => fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))

describe("EntregaDialog: cerrar", () => {
  const abrir = () =>
    render(
      <EntregaDialog
        open
        onClose={onClose}
        onSuccess={vi.fn()}
        encargadoNombre="Luis"
        orden={{ id: "o1", numeroOrden: 1, dispositivo: "A52", costoFinal: 9000, cliente: { nombre: "Ana", telefono: "" } }}
      />
    )

  it("sin nada cargado cierra directo", async () => {
    abrir()
    cancelar()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(modal.confirm).not.toHaveBeenCalled()
  })

  it("con una firma pregunta, y al seguir no se pierde nada", async () => {
    abrir()
    fireEvent.click(screen.getAllByRole("button", { name: "Firmar" })[0])
    cancelar()
    await waitFor(() => expect(modal.confirm).toHaveBeenCalledTimes(1))
    expect(modal.confirm.mock.calls[0][0].description).toMatch(/firma/i)
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([
    ["las notas", "Notas de entrega (opcional)", "Se lleva el cargador"],
    ["el total", "Total a cobrar", "12.000"],
    ["los días de garantía", "Días de garantía", "60"],
  ])("también pregunta por %s, y con Escape", async (_que, campo, valor) => {
    modal.confirm.mockResolvedValue(true)
    abrir()
    fireEvent.change(screen.getByLabelText(campo), { target: { value: valor } })
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(modal.confirm).toHaveBeenCalledTimes(1)
  })
})

describe("EntregaLoteDialog: cerrar", () => {
  const abrir = () =>
    render(
      <EntregaLoteDialog
        open
        onClose={onClose}
        onSuccess={vi.fn()}
        recepcionId="r1"
        ordenes={[{ id: "o1", numeroOrden: 7, dispositivo: "A52", costoFinal: null, presupuesto: 9000 }]}
        descuentoTipo={null}
        descuentoValor={null}
      />
    )

  it("sin tocar nada cierra directo", async () => {
    abrir()
    cancelar()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(modal.confirm).not.toHaveBeenCalled()
  })

  it("con un costo cambiado pregunta antes", async () => {
    abrir()
    fireEvent.change(screen.getByLabelText("Costo final #7"), { target: { value: "12.000" } })
    cancelar()
    await waitFor(() => expect(modal.confirm).toHaveBeenCalledTimes(1))
    expect(onClose).not.toHaveBeenCalled()
  })
})

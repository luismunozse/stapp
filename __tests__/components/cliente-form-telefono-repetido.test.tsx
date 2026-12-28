import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { ClienteForm } from "@/components/clientes/cliente-form"
import type { Cliente } from "@/types"

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { role: "ADMIN" } } }),
}))

const respuesta = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

const REPETIDO = {
  error: "Ya existe un cliente con ese teléfono: Juan Pérez",
  code: "TELEFONO_REPETIDO",
  quienes: "Juan Pérez",
}

const fetchMock = vi.fn()
const cuerpo = (n: number) => JSON.parse(fetchMock.mock.calls[n][1].body)

function montar(cliente?: Cliente) {
  const onSuccess = vi.fn()
  const onClose = vi.fn()
  render(
    <ModalProvider>
      <ClienteForm open cliente={cliente} onClose={onClose} onSuccess={onSuccess} />
    </ModalProvider>
  )
  return { onSuccess, onClose }
}

function completarYGuardar() {
  fireEvent.change(screen.getByLabelText("Nombre *"), { target: { value: "Ana Gómez" } })
  fireEvent.change(screen.getByLabelText("Teléfono *"), { target: { value: "1123456789" } })
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
}

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

describe("ClienteForm con un teléfono que ya está registrado", () => {
  it("avisa de quién es y, si se confirma, lo agrega igual", async () => {
    fetchMock
      .mockResolvedValueOnce(respuesta(409, REPETIDO))
      .mockResolvedValueOnce(respuesta(201, { id: "c-nuevo", nombre: "Ana Gómez" }))
    const { onSuccess } = montar()

    completarYGuardar()

    expect(await screen.findByText("Ese teléfono ya está registrado")).toBeInTheDocument()
    expect(screen.getByText(/ya está en la ficha de Juan Pérez/)).toBeInTheDocument()
    expect(cuerpo(0)).not.toHaveProperty("permitirTelefonoRepetido")

    fireEvent.click(screen.getByRole("button", { name: "Agregar igual" }))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: "c-nuevo" })))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(cuerpo(1)).toMatchObject({ telefono: "1123456789", permitirTelefonoRepetido: true })
  })

  it("si vuelve, no guarda y conserva lo escrito", async () => {
    fetchMock.mockResolvedValueOnce(respuesta(409, REPETIDO))
    const { onSuccess, onClose } = montar()

    completarYGuardar()
    fireEvent.click(await screen.findByRole("button", { name: "Volver" }))

    await waitFor(() => expect(screen.getByText("Guardar")).toBeEnabled())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Teléfono *")).toHaveValue("1123456789")
  })

  it("al editar pregunta lo mismo con su propio texto", async () => {
    fetchMock
      .mockResolvedValueOnce(respuesta(409, { ...REPETIDO, quienes: null }))
      .mockResolvedValueOnce(respuesta(200, { id: "c-ana" }))
    const { onSuccess } = montar({
      id: "c-ana",
      nombre: "Ana",
      telefono: "1199998888",
      email: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as Cliente)

    completarYGuardar()

    expect(await screen.findByText(/ya está en la ficha de otro cliente/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Guardar igual" }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    expect(cuerpo(1).permitirTelefonoRepetido).toBe(true)
  })

  it("otro 409 se sigue mostrando como error", async () => {
    fetchMock.mockResolvedValueOnce(respuesta(409, { error: "La operación ya se está registrando." }))
    montar()

    completarYGuardar()

    expect(await screen.findByText("La operación ya se está registrando.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Agregar igual" })).not.toBeInTheDocument()
  })
})

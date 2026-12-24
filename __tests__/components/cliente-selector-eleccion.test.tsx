// Elegir a Juan y escribir otro nombre dejaba elegido a Juan: la orden o el presupuesto
// salían a nombre de otra persona.
import { useState } from "react"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { ClienteSelector } from "@/components/cotizaciones/cliente-selector"

vi.mock("@/components/clientes/cliente-form", () => ({
  ClienteForm: ({ open, onSuccess }: any) =>
    open ? <button onClick={() => onSuccess({ id: "c9", nombre: "Cliente Nuevo" })}>guardar cliente nuevo</button> : null,
}))

const JUAN = { id: "c1", nombre: "Juan Pérez", telefono: "3511111111" }
const MARIA = { id: "c2", nombre: "María Gómez", telefono: "3512222222" }

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).includes("search=")) {
        const q = decodeURIComponent(String(url).split("search=")[1].split("&")[0]).toLowerCase()
        return { ok: true, json: async () => ({ data: [JUAN, MARIA].filter((c) => c.nombre.toLowerCase().includes(q)) }) } as Response
      }
      return { ok: true, json: async () => JUAN } as Response
    })
  )
})
afterEach(() => vi.unstubAllGlobals())

const onChange = vi.fn()
function Prueba({ inicial = null }: { inicial?: string | null }) {
  const [id, setId] = useState<string | null>(inicial)
  return (
    <ModalProvider>
      <ClienteSelector value={id} onChange={(nuevo, c) => { onChange(nuevo, c); setId(nuevo) }} />
      <output data-testid="elegido">{id ?? "ninguno"}</output>
    </ModalProvider>
  )
}
const campo = () => screen.getByRole("textbox", { name: "Cliente" })
const elegido = () => screen.getByTestId("elegido").textContent

async function elegirAJuan() {
  fireEvent.change(campo(), { target: { value: "Juan" } })
  fireEvent.click(await screen.findByRole("button", { name: /Juan Pérez/ }))
  expect(elegido()).toBe("c1")
}

describe("ClienteSelector: a quién queda elegido", () => {
  beforeEach(() => onChange.mockClear())

  it("escribir otro nombre suelta al cliente elegido y conserva lo escrito", async () => {
    render(<Prueba />)
    await elegirAJuan()
    expect(screen.getByText(/Cliente elegido/)).toHaveTextContent("Juan Pérez")

    fireEvent.change(campo(), { target: { value: "María" } })
    expect(elegido()).toBe("ninguno")
    expect(onChange).toHaveBeenLastCalledWith(null, null)
    expect(campo()).toHaveValue("María")
    expect(screen.queryByText(/Cliente elegido/)).not.toBeInTheDocument()

    fireEvent.click(await screen.findByRole("button", { name: /María Gómez/ }))
    expect(elegido()).toBe("c2")
    expect(screen.getByText(/Cliente elegido/)).toHaveTextContent("María Gómez")
  })

  it("avisa que no hay nadie elegido si se escribió un nombre y no se tocó la lista", async () => {
    render(<Prueba />)
    fireEvent.change(campo(), { target: { value: "María" } })
    await screen.findByRole("button", { name: /María Gómez/ })
    fireEvent.mouseDown(document.body)
    expect(screen.getByText(/Todavía no elegiste un cliente/)).toBeInTheDocument()
  })

  it("al editar muestra al cliente guardado, y cambiar el texto también lo suelta", async () => {
    render(<Prueba inicial="c1" />)
    await waitFor(() => expect(campo()).toHaveValue("Juan Pérez"))
    expect(elegido()).toBe("c1")
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(campo(), { target: { value: "Juan Pére" } })
    expect(elegido()).toBe("ninguno")
    expect(campo()).toHaveValue("Juan Pére")
  })

  it("el alta de un cliente nuevo lo deja elegido", async () => {
    render(<Prueba />)
    await elegirAJuan()
    fireEvent.click(screen.getByRole("button", { name: "Crear nuevo cliente" }))
    fireEvent.click(screen.getByText("guardar cliente nuevo"))
    expect(elegido()).toBe("c9")
    expect(campo()).toHaveValue("Cliente Nuevo")
  })

  it("si la búsqueda falla lo dice, en vez de \"No se encontraron clientes\"", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response))
    render(<Prueba />)
    fireEvent.change(campo(), { target: { value: "Juan" } })
    expect(await screen.findByRole("button", { name: "Reintentar" })).toBeInTheDocument()
    expect(screen.queryByText("No se encontraron clientes")).not.toBeInTheDocument()
  })
})

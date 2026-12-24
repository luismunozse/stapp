import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import ContactoPage from "@/app/empresa/contacto/page"
import { CONTACT_EMAIL } from "@/lib/contact"

function completar() {
  fireEvent.change(screen.getByLabelText(/Nombre completo/), { target: { value: "Juan" } })
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "juan@ejemplo.com" } })
  fireEvent.change(screen.getByLabelText(/Asunto/), { target: { value: "Precio" } })
  fireEvent.change(screen.getByLabelText(/Mensaje/), { target: { value: "Hola" } })
}

const enviar = () => fireEvent.click(screen.getByRole("button", { name: /Enviar mensaje/ }))

describe("formulario de contacto", () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("sólo dice que se envió cuando el servidor lo aceptó", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))
    render(<ContactoPage />)
    completar()
    enviar()

    expect(await screen.findByRole("status")).toHaveTextContent(/Recibimos tu mensaje/)
    expect(fetchMock.mock.calls[0][0]).toBe("/api/public/contacto")
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ nombre: "Juan", mensaje: "Hola", sitio: "" })
    expect(screen.getByLabelText(/Mensaje/)).toHaveValue("")
  })

  it.each([
    ["el servidor lo rechazó", () => Promise.resolve(new Response(JSON.stringify({ error: "No pudimos enviar tu mensaje." }), { status: 502 }))],
    ["no hay conexión", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("si %s conserva lo escrito y ofrece otra vía", async (_caso, respuesta) => {
    fetchMock.mockImplementation(respuesta)
    render(<ContactoPage />)
    completar()
    enviar()

    const aviso = await screen.findByRole("alert")
    expect(aviso).toHaveTextContent(/No pudimos enviar tu mensaje/)
    expect(aviso.querySelector('a[href^="https://wa.me/"]')).not.toBeNull()
    expect(aviso.querySelector(`a[href^="mailto:${CONTACT_EMAIL}"]`)).not.toBeNull()
    expect(screen.queryByText(/Recibimos tu mensaje/)).not.toBeInTheDocument()
    expect(screen.getByLabelText(/Mensaje/)).toHaveValue("Hola")
    await waitFor(() => expect(screen.getByRole("button", { name: /Enviar mensaje/ })).toBeEnabled())
  })

  it("el campo trampa no se ve ni se anuncia", () => {
    const { container } = render(<ContactoPage />)
    const trampa = container.querySelector('input[name="sitio"]')!
    expect(trampa).toHaveAttribute("tabindex", "-1")
    expect(trampa.closest('[aria-hidden="true"]')).not.toBeNull()
  })
})

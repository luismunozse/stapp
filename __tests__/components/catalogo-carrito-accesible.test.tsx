import { describe, it, expect, vi } from "vitest"
import { useState } from "react"
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { CartDrawer } from "@/components/catalogo-public/cart-drawer"

const funda = { id: "i1", nombre: "Funda", precio: 1500, cantidad: 1, stock_disponible: null }

function Pagina() {
  const [abierto, setAbierto] = useState(false)
  return (
    <>
      <button onClick={() => setAbierto(true)}>Ver carrito</button>
      <CartDrawer
        open={abierto}
        onClose={() => setAbierto(false)}
        cart={{
          items: [funda], total: 1500, count: 1,
          cartKey: (i: { id: string }) => i.id,
          setCantidad: vi.fn(), remove: vi.fn(), clear: vi.fn(),
        } as never}
        slug="taller"
        titulo="Taller Sur"
        formatPrecio={(n) => `$${n}`}
        brandColor="#2563eb"
        recibePedidos
        whatsapp="5491112345678"
      />
    </>
  )
}

function abrir() {
  render(<Pagina />)
  const boton = screen.getByRole("button", { name: "Ver carrito" })
  boton.focus()
  fireEvent.click(boton)
  return { boton, dialogo: screen.getByRole("dialog", { name: "Tu solicitud" }) }
}

describe("CartDrawer — teclado y lectores de pantalla", () => {
  it("es un diálogo con nombre y el foco entra al abrirlo", () => {
    const { dialogo } = abrir()
    expect(dialogo).toHaveAttribute("aria-modal", "true")
    expect(dialogo).toContainElement(document.activeElement as HTMLElement)
  })

  it("Tab no se escapa del carrito, en ninguno de los dos sentidos", () => {
    const { dialogo } = abrir()
    const cerrar = within(dialogo).getByRole("button", { name: "Cerrar" })
    const continuar = within(dialogo).getByRole("button", { name: "Continuar" })
    continuar.focus()
    fireEvent.keyDown(continuar, { key: "Tab" })
    expect(cerrar).toHaveFocus()
    fireEvent.keyDown(cerrar, { key: "Tab", shiftKey: true })
    expect(continuar).toHaveFocus()
  })

  it("Escape lo cierra y el foco vuelve a donde estaba", async () => {
    const { boton } = abrir()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(boton).toHaveFocus()
  })

  it("al pasar a los datos el foco no se pierde con el botón que desaparece", () => {
    const { dialogo } = abrir()
    const continuar = within(dialogo).getByRole("button", { name: "Continuar" })
    continuar.focus()
    fireEvent.click(continuar)
    expect(within(dialogo).getByRole("heading", { name: "Tus datos" })).toHaveFocus()
  })

  it("el comentario y los botones de cantidad dicen de qué producto son", () => {
    const { dialogo } = abrir()
    expect(within(dialogo).getByRole("button", { name: "Sumar uno a Funda" })).toBeInTheDocument()
    fireEvent.click(within(dialogo).getByRole("button", { name: /Agregar comentario o foto/ }))
    expect(within(dialogo).getByRole("textbox", { name: "Comentario sobre Funda" })).toBeInTheDocument()
  })
})

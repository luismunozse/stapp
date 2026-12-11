import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { PedidoClienteNota } from "@/components/cotizaciones/pedido-cliente-nota"

describe("PedidoClienteNota", () => {
  it("muestra el comentario y las fotos del cliente", () => {
    render(<PedidoClienteNota comentario="Es para el A52" adjuntos={["https://a.test/1.jpg", "https://a.test/2.jpg"]} />)
    expect(screen.getByText("Es para el A52")).toBeInTheDocument()
    const links = screen.getAllByRole("link")
    expect(links).toHaveLength(2)
    expect(links[0]).toHaveAttribute("href", "https://a.test/1.jpg")
  })

  it("no muestra nada si la línea no trae comentario ni fotos", () => {
    const { container } = render(<PedidoClienteNota comentario="  " adjuntos={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})

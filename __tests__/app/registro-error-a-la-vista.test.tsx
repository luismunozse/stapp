import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import RegistroPage from "@/app/(auth)/registro/page"

describe("Registro: el error se ve sin subir la pantalla", () => {
  const alCentro = vi.fn()
  beforeEach(() => {
    alCentro.mockClear()
    Element.prototype.scrollIntoView = alCentro
  })

  it("sale justo arriba del botón, y vuelve a mostrarse si se insiste", async () => {
    render(<RegistroPage />)
    const crear = await screen.findByRole("button", { name: "Crear cuenta gratis" })

    fireEvent.click(crear)
    const aviso = screen.getByRole("alert")
    expect(aviso).toHaveTextContent("El nombre del negocio es requerido")
    expect(aviso.nextElementSibling).toBe(crear)
    expect(alCentro).toHaveBeenCalledTimes(1)

    fireEvent.click(crear)
    expect(alCentro).toHaveBeenCalledTimes(2)
  })
})

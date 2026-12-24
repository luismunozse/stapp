import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"

const { ruta } = vi.hoisted(() => ({ ruta: { actual: "/" } }))
vi.mock("next/navigation", () => ({ usePathname: () => ruta.actual }))

import { CookieConsent } from "@/components/cookie-consent"

describe("aviso de cookies", () => {
  beforeEach(() => localStorage.clear())

  it("en los textos legales no tapa la página que explica las cookies", async () => {
    ruta.actual = "/legal/cookies"
    render(<CookieConsent />)
    expect(await screen.findByText("Utilizamos cookies", {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cerrar" })).not.toBeInTheDocument()
  })

  it("en la portada sigue el fondo que cierra el aviso", async () => {
    ruta.actual = "/"
    render(<CookieConsent />)
    expect(await screen.findByRole("button", { name: "Cerrar" }, { timeout: 3000 })).toBeInTheDocument()
  })
})

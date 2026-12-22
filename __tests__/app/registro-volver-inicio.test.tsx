import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import RegistroPage from "@/app/(auth)/registro/page"
import VerificarPage from "@/app/(auth)/registro/verificar/page"

// En el subdominio de un negocio, "/" sin sesión redirige a /login.
describe.each([
  ["registro", RegistroPage],
  ["verificar email", VerificarPage],
])("«Volver al inicio» en %s", (_nombre, Pagina) => {
  const original = window.location

  function abrirEn(hostname: string) {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { hostname, href: `https://${hostname}/registro`, search: "", pathname: "/registro" },
    })
    render(<Pagina />)
  }

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "stapp.com.ar")
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    Object.defineProperty(window, "location", { configurable: true, value: original })
  })

  it("sale al dominio raíz desde un subdominio", async () => {
    abrirEn("taller-juan.stapp.com.ar")
    expect(await screen.findByRole("link", { name: "Volver al inicio" })).toHaveAttribute("href", "https://stapp.com.ar/")
  })

  it("queda en / desde el dominio raíz", async () => {
    abrirEn("stapp.com.ar")
    expect(await screen.findByRole("link", { name: "Volver al inicio" })).toHaveAttribute("href", "/")
  })
})

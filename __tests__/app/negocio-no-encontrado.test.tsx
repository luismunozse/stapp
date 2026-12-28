import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

const h = vi.hoisted(() => ({ nativa: true }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ signIn: vi.fn(), signOut: vi.fn() }))
vi.mock("@/lib/capacitor", () => ({ isNativePlatform: () => h.nativa }))
vi.mock("@/hooks/use-is-native-platform", () => ({ useIsNativePlatform: () => h.nativa }))
vi.mock("@/hooks/use-native-google-sign-in", () => ({ useNativeGoogleSignInAvailable: () => false }))
vi.mock("@/components/auth/auth-split-layout", () => ({ AuthSplitLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

import TenantNotFoundPage from "@/app/tenant-not-found/page"
import LoginPage from "@/app/(auth)/login/page"

const CAMBIAR = "https://stapp.com.ar/app-entry?cambiar=1"

beforeEach(() => { h.nativa = true; vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "stapp.com.ar") })

describe("Negocio no encontrado", () => {
  it("en la app ofrece cambiar de negocio", () => {
    render(<TenantNotFoundPage />)
    expect(screen.getByRole("link", { name: /Cambiar de negocio/ })).toHaveAttribute("href", CAMBIAR)
  })

  it("en la web sigue ofreciendo ir al sitio", () => {
    h.nativa = false
    render(<TenantNotFoundPage />)
    expect(screen.queryByRole("link", { name: /Cambiar de negocio/ })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Ir a stapp.com.ar/ })).toHaveAttribute("href", "https://stapp.com.ar")
  })

  // Relativo, en un subdominio inexistente el proxy volvía a esta misma pantalla.
  it("el registro va al dominio principal", () => {
    render(<TenantNotFoundPage />)
    expect(screen.getByRole("link", { name: /Registralo acá/ })).toHaveAttribute("href", "https://stapp.com.ar/registro")
  })
})

it("Cambiar de empresa, en el login de la app, abre la elección de negocio", async () => {
  const original = window.location
  const destino = { hostname: "taller-juan.stapp.com.ar", href: "", search: "", replace: vi.fn() }
  Object.defineProperty(window, "location", { configurable: true, value: destino })
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ tenant: { nombre: "Taller Juan" } }))))
  try {
    render(<LoginPage />)
    fireEvent.click(await screen.findByRole("button", { name: "Cambiar de empresa" }))
    expect(destino.href).toBe(CAMBIAR)
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: original })
    vi.unstubAllGlobals()
  }
})

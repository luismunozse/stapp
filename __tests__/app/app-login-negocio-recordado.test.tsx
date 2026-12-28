import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

const h = vi.hoisted(() => ({ nativa: true, params: new URLSearchParams() }))
vi.mock("next/navigation", () => ({
  useSearchParams: () => h.params,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("next-auth/react", () => ({ signIn: vi.fn(async () => ({ ok: true, error: null })), signOut: vi.fn() }))
vi.mock("@/lib/capacitor", () => ({ isNativePlatform: () => h.nativa }))
vi.mock("@/hooks/use-is-native-platform", () => ({ useIsNativePlatform: () => h.nativa }))
vi.mock("@/hooks/use-native-google-sign-in", () => ({ useNativeGoogleSignInAvailable: () => true }))
vi.mock("@/lib/native-google-signin", () => ({
  nativeGoogleSignIn: vi.fn(async () => "token-google"),
  NativeGoogleSignInCancelled: class extends Error {},
}))
vi.mock("@/components/shared/business-logo", () => ({ BusinessLogo: () => null }))
vi.mock("@/components/auth/auth-split-layout", () => ({
  AuthSplitLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import GoogleAuthPage from "@/app/google-auth/page"
import LoginPage from "@/app/(auth)/login/page"
import { TENANT_STORAGE_KEY } from "@/lib/app-entry-tenants"

const PANEL = "https://taller-juan.stapp.com.ar/dashboard"

// La app abre en /app-entry y pide el identificador si no recuerda el negocio.
// Quien entraba por el dominio raíz, sin haberlo elegido, tenía que escribirlo
// en cada apertura.
describe("entrar por el dominio raíz en la app", () => {
  const original = window.location
  let destino: { href: string }
  const replace = vi.fn((url: string) => {
    destino.href = url
  })

  beforeEach(() => {
    h.nativa = true
    h.params = new URLSearchParams()
    replace.mockClear()
    localStorage.clear()
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_CLIENT_ID", "cliente")
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "stapp.com.ar")
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === "/api/auth/user-organization"
          ? new Response(JSON.stringify({ organization: { slug: "taller-juan" } }))
          : new Response("{}", { status: 404 })
      )
    )
    destino = { href: "" }
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        hostname: "localhost",
        replace,
        get href() { return destino.href },
        set href(v: string) { destino.href = v },
      },
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    localStorage.clear()
    Object.defineProperty(window, "location", { configurable: true, value: original })
  })

  const conGoogle = async () => {
    render(<GoogleAuthPage />)
    fireEvent.click(await screen.findByRole("button", { name: /Continuar con Google/ }))
    await waitFor(() => expect(destino.href).toBe(PANEL))
  }
  const conEmail = async () => {
    render(<LoginPage />)
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "juan@taller.com" } })
    fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "secreta123" } })
    fireEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }))
    await waitFor(() => expect(destino.href).not.toBe(""), { timeout: 3000 })
  }

  it("con Google recuerda el negocio", async () => {
    await conGoogle()
    expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBe("taller-juan")
  })

  it("con email y contraseña también, y el login no queda en el historial", async () => {
    await conEmail()
    expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBe("taller-juan")
    expect(replace).toHaveBeenCalledTimes(1)
  })

  it("en el navegador no guarda nada y navega como siempre", async () => {
    h.nativa = false
    await conEmail()
    expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBeNull()
    expect(replace).not.toHaveBeenCalled()
  })
})

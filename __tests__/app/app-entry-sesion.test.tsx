import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

import AppEntryPage from "@/app/app-entry/page"
import { ESPERA_SESION_MS, RECENT_TENANTS_KEY, TENANT_STORAGE_KEY } from "@/lib/app-entry-tenants"

const LOGIN = "https://taller-juan.stapp.com.ar/login"
const PANEL = "https://taller-juan.stapp.com.ar/dashboard"

// La app de Android abre siempre en /app-entry. Mandaba al login aunque la
// sesión siguiera viva: había que volver a entrar en cada apertura.
describe("/app-entry con un negocio guardado", () => {
  const locationOriginal = window.location
  const replace = vi.fn()
  const fetchMock = vi.fn()

  beforeEach(() => {
    replace.mockReset()
    fetchMock.mockReset()
    localStorage.clear()
    localStorage.setItem(TENANT_STORAGE_KEY, "taller-juan")
    vi.stubGlobal("fetch", fetchMock)
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { hostname: "stapp.com.ar", href: "https://stapp.com.ar/app-entry", replace },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    localStorage.clear()
    Object.defineProperty(window, "location", { configurable: true, value: locationOriginal })
  })

  const responde = (body: unknown, status = 200) =>
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }))

  it("con la sesión vigente entra directo al panel", async () => {
    responde({ user: { id: "u1", organizationId: "org-1" } })
    render(<AppEntryPage />)
    await waitFor(() => expect(replace).toHaveBeenCalledWith(PANEL))
    expect(replace).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({ cache: "no-store" }))
  })

  // Ante cualquier duda, el login: el panel devolvería ahí una sesión que no
  // sirve, y un rebote entre los dos fue lo que dejó la app sin abrir (#742).
  it.each([
    ["sin sesión", null, 200],
    ["con la sesión revocada o vencida", { user: { id: "u1", organizationId: "org-1" }, error: "RefreshTokenExpired" }, 200],
    ["sin negocio en la sesión", { user: { id: "u1" } }, 200],
    ["si el servidor falla", { error: "x" }, 500],
    ["si hay demasiados pedidos", { error: "x" }, 429],
  ])("%s va al login", async (_caso, body, status) => {
    responde(body, status)
    render(<AppEntryPage />)
    await waitFor(() => expect(replace).toHaveBeenCalledWith(LOGIN))
    expect(replace).toHaveBeenCalledTimes(1)
  })

  it("sin conexión va al login", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    render(<AppEntryPage />)
    await waitFor(() => expect(replace).toHaveBeenCalledWith(LOGIN))
  })

  it("si la respuesta no llega no se queda esperando: va al login", async () => {
    vi.useFakeTimers()
    fetchMock.mockReturnValue(new Promise(() => {}))
    render(<AppEntryPage />)
    await vi.advanceTimersByTimeAsync(ESPERA_SESION_MS - 1)
    expect(replace).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(replace).toHaveBeenCalledExactlyOnceWith(LOGIN)
  })

  it("elegir un negocio reciente también aprovecha la sesión", async () => {
    localStorage.removeItem(TENANT_STORAGE_KEY)
    localStorage.setItem(RECENT_TENANTS_KEY, JSON.stringify(["taller-juan"]))
    responde({ user: { id: "u1", organizationId: "org-1" } })
    render(<AppEntryPage />)
    fireEvent.click(await screen.findByRole("button", { name: /^taller-juan/ }))
    await waitFor(() => expect(replace).toHaveBeenCalledWith(PANEL))
    expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBe("taller-juan")
  })
})

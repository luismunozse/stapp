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
    negocio = { body: { tenant: { nombre: "Taller Juan" } }, status: 200 }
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

  let negocio: { body: unknown; status: number }
  const responde = (body: unknown, status = 200) =>
    fetchMock.mockImplementation(async (url: string) =>
      String(url).startsWith("/api/public/tenant")
        ? new Response(JSON.stringify(negocio.body), { status: negocio.status })
        : new Response(JSON.stringify(body), { status }))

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

  // Guardaba el nombre antes de saber si existía: un error de tipeo dejaba la app atada a
  // "Negocio no encontrado" en cada apertura, sin forma de cambiarlo.
  describe("negocio mal escrito o que ya no existe", () => {
    const escribir = async (slug: string) => {
      fireEvent.change(await screen.findByLabelText("Identificador"), { target: { value: slug } })
      fireEvent.click(screen.getByRole("button", { name: /Continuar/ }))
    }

    it("si no existe, avisa ahí mismo y no lo recuerda", async () => {
      localStorage.clear()
      negocio.body = { tenant: null }
      responde(null)
      render(<AppEntryPage />)
      await escribir("taler-juan")
      expect(await screen.findByRole("alert")).toHaveTextContent(/No encontramos/)
      expect(screen.getByLabelText("Identificador")).toHaveValue("taler-juan")
      expect(replace).not.toHaveBeenCalled()
      expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBeNull()
      expect(localStorage.getItem(RECENT_TENANTS_KEY) ?? "[]").toBe("[]")
    })

    it("si existe, lo recuerda y entra", async () => {
      localStorage.clear()
      responde(null)
      render(<AppEntryPage />)
      await escribir("taller-juan")
      await waitFor(() => expect(replace).toHaveBeenCalledWith(LOGIN))
      expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBe("taller-juan")
    })

    it("si no se pudo consultar, entra igual pero no lo recuerda todavía", async () => {
      localStorage.clear()
      negocio = { body: { error: "x" }, status: 500 }
      responde(null)
      render(<AppEntryPage />)
      await escribir("taller-juan")
      await waitFor(() => expect(replace).toHaveBeenCalledWith(LOGIN))
      expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBeNull()
    })

    it("una app que ya quedó atada a un nombre inexistente se suelta sola", async () => {
      localStorage.setItem(RECENT_TENANTS_KEY, JSON.stringify(["taller-juan", "otro"]))
      negocio.body = { tenant: null }
      responde(null)
      render(<AppEntryPage />)
      expect(await screen.findByLabelText("Identificador")).toBeInTheDocument()
      expect(replace).not.toHaveBeenCalled()
      expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBeNull()
      expect(JSON.parse(localStorage.getItem(RECENT_TENANTS_KEY)!)).toEqual(["otro"])
    })

    it("un corte al abrir no olvida el negocio guardado", async () => {
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
      render(<AppEntryPage />)
      await waitFor(() => expect(replace).toHaveBeenCalledWith(LOGIN))
      expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBe("taller-juan")
    })
  })

  // "Cambiar de empresa" borraba lo guardado en el subdominio del negocio, pero /app-entry lee lo
  // del dominio raíz: volvía siempre al mismo.
  it("con ?cambiar=1 olvida el negocio y deja elegir otro", async () => {
    Object.assign(window.location, { search: "?cambiar=1" })
    localStorage.setItem(RECENT_TENANTS_KEY, JSON.stringify(["taller-juan"]))
    responde({ user: { id: "u1", organizationId: "org-1" } })
    render(<AppEntryPage />)
    expect(await screen.findByLabelText("Identificador")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^taller-juan/ })).toBeInTheDocument()
    expect(replace).not.toHaveBeenCalled()
    expect(localStorage.getItem(TENANT_STORAGE_KEY)).toBeNull()
  })
})

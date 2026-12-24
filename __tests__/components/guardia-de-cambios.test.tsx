/**
 * Salir de una pantalla de configuración con cambios sin guardar pregunta antes
 * (auditoría impeccable 2026-12-23, 3.10).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react"
import { ModalProvider } from "@/contexts/modal-context"
import { GuardiaDeCambios } from "@/components/layout/guardia-de-cambios"
import { useCambiosSinGuardar } from "@/hooks/use-cambios-sin-guardar"
import { confirmarSalida, hayCambiosSinGuardar } from "@/lib/cambios-sin-guardar"

const { push, router } = vi.hoisted(() => {
  const push = vi.fn()
  return { push, router: { push, replace: vi.fn() } }
})
vi.mock("next/navigation", () => ({ useRouter: () => router }))

function Formulario({ sucio }: { sucio: boolean }) {
  useCambiosSinGuardar(sucio)
  return null
}

const onClickEnlace = vi.fn()
const arbol = (sucio: boolean) => (
  <ModalProvider>
    <GuardiaDeCambios />
    <Formulario sucio={sucio} />
    <a href="/clientes?x=1" onClick={onClickEnlace}>Clientes</a>
    <a href="/configuracion?tab=avisos">Otra pestaña</a>
    <a href="https://wa.me/549" target="_blank" rel="noreferrer">WhatsApp</a>
  </ModalProvider>
)

const PREGUNTA = "Tenés cambios sin guardar"

beforeEach(() => {
  vi.clearAllMocks()
  window.history.replaceState(null, "", "/configuracion?tab=empresa")
})

describe("GuardiaDeCambios", () => {
  it("sin cambios no se mete con los enlaces", () => {
    render(arbol(false))
    fireEvent.click(screen.getByText("Clientes"))
    expect(onClickEnlace.mock.calls[0][0].defaultPrevented).toBe(false)
    expect(screen.queryByText(PREGUNTA)).not.toBeInTheDocument()
  })

  it("con cambios pregunta y, si se confirma, va al destino", async () => {
    render(arbol(true))
    fireEvent.click(screen.getByText("Clientes"))
    expect(await screen.findByText(PREGUNTA)).toBeInTheDocument()
    expect(onClickEnlace.mock.calls[0][0].defaultPrevented).toBe(true)
    expect(push).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Salir sin guardar" }))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/clientes?x=1"))
  })

  it("seguir editando no navega", async () => {
    render(arbol(true))
    fireEvent.click(screen.getByText("Clientes"))
    fireEvent.click(await screen.findByRole("button", { name: "Seguir editando" }))
    await waitFor(() => expect(screen.queryByText(PREGUNTA)).not.toBeInTheDocument())
    expect(push).not.toHaveBeenCalled()
  })

  it("no pregunta al cambiar de pestaña en la misma pantalla ni al abrir otra ventana", () => {
    render(arbol(true))
    fireEvent.click(screen.getByText("Otra pestaña"))
    fireEvent.click(screen.getByText("WhatsApp"))
    expect(screen.queryByText(PREGUNTA)).not.toBeInTheDocument()
  })

  it("cerrar o recargar la ventana avisa solo si hay cambios", () => {
    const { rerender } = render(arbol(false))
    const limpio = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(limpio)
    expect(limpio.defaultPrevented).toBe(false)

    rerender(arbol(true))
    const sucio = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(sucio)
    expect(sucio.defaultPrevented).toBe(true)
  })

  it("Atrás: el router no se entera hasta que se confirma", async () => {
    window.history.replaceState(null, "", "/dashboard")
    window.history.pushState(null, "", "/configuracion")
    const alRouter = vi.fn()
    window.addEventListener("popstate", alRouter)
    render(arbol(true))

    act(() => window.history.back())
    expect(await screen.findByText(PREGUNTA)).toBeInTheDocument()
    expect(window.location.pathname).toBe("/configuracion")
    expect(alRouter).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Salir sin guardar" }))
    await waitFor(() => expect(alRouter).toHaveBeenCalledTimes(1))
    expect(window.location.pathname).toBe("/dashboard")
    window.removeEventListener("popstate", alRouter)
  })

  it("confirmarSalida deja pasar cuando el formulario ya no está", async () => {
    const { rerender } = render(arbol(true))
    rerender(arbol(false))
    await expect(confirmarSalida()).resolves.toBe(true)
  })
})

describe("ConfiguracionForm: cambios sin guardar", () => {
  const CONFIG = { nombreEmpresa: "Taller Test", pais: "AR", moneda: "ARS", ivaRegimen: "EXENTO", logoUrl: "https://x.test/logo.png" }

  async function montar() {
    global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ...CONFIG }) })) as unknown as typeof fetch
    const { ConfiguracionForm } = await import("@/components/configuracion/configuracion-form")
    render(
      <ModalProvider>
        <GuardiaDeCambios />
        <ConfiguracionForm initialTab="empresa" />
        <a href="/clientes" onClick={onClickEnlace}>Clientes</a>
      </ModalProvider>
    )
    return (await screen.findByLabelText("Nombre de la Empresa")) as HTMLInputElement
  }

  it("recién cargada no pregunta; con un campo cambiado, sí; guardada, no", async () => {
    const nombre = await montar()
    fireEvent.click(screen.getByText("Clientes"))
    expect(onClickEnlace.mock.calls.at(-1)![0].defaultPrevented).toBe(false)

    fireEvent.change(nombre, { target: { value: "Otro nombre" } })
    fireEvent.click(screen.getByText("Clientes"))
    fireEvent.click(await screen.findByRole("button", { name: "Seguir editando" }))
    expect(nombre).toHaveValue("Otro nombre")

    CONFIG.nombreEmpresa = "Otro nombre"
    fireEvent.click(screen.getByRole("button", { name: /Guardar cambios/ }))
    await screen.findByText("Configuración guardada exitosamente")
    expect(hayCambiosSinGuardar()).toBe(false)
  })
})

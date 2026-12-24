/** Un solo índice de ajustes para el buscador de Configuración y la paleta (Ctrl+K). */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SWRConfig } from "swr"

const { push, router } = vi.hoisted(() => {
  const push = vi.fn()
  return { push, router: { push, refresh: vi.fn(), replace: vi.fn() } }
})
vi.mock("next/navigation", () => ({
  usePathname: () => "/configuracion",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}))

import { ModalProvider } from "@/contexts/modal-context"
import { AJUSTES, coincideAjuste } from "@/components/configuracion/ajustes"
import { BuscadorAjustes } from "@/components/configuracion/buscador-ajustes"
import { CONFIG_TABS } from "@/components/configuracion/config-tabs"
import { ConfiguracionForm } from "@/components/configuracion/configuracion-form"
import { SettingsNav } from "@/components/configuracion/settings-nav"
import { GlobalSearch } from "@/components/shared/global-search"
import { ORG_FEATURES_APAGADAS, accionesVisibles, itemsVisibles } from "@/lib/navegacion"

let disponible: unknown
const pedidos: string[] = []

beforeEach(() => {
  push.mockClear()
  pedidos.length = 0
  disponible = { arca: true, importaciones: true }
  window.history.replaceState(null, "", "/ordenes")
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      pedidos.push(String(url))
      const cuerpo = String(url).includes("/disponible")
        ? disponible
        : String(url).startsWith("/api/search")
          ? { clientes: [], ordenes: [] }
          : { nombreEmpresa: "Taller", pais: "AR", moneda: "ARS", facturacionElectronicaDisponible: true }
      return { ok: true, status: 200, json: async () => cuerpo }
    })
  )
})

const conSWR = (nodo: React.ReactNode) => <SWRConfig value={{ provider: () => new Map() }}>{nodo}</SWRConfig>

async function abrirConfiguracion() {
  window.history.replaceState(null, "", "/configuracion")
  render(
    conSWR(
      <ModalProvider>
        <BuscadorAjustes />
        <ConfiguracionForm secciones={<SettingsNav />} seguridad={<p>seguridad</p>} />
      </ModalProvider>
    )
  )
  await screen.findByLabelText("Nombre de la Empresa")
}

function abrirPaleta(role: string) {
  render(
    conSWR(
      <GlobalSearch navItems={itemsVisibles(role, ORG_FEATURES_APAGADAS)} acciones={accionesVisibles(role, ORG_FEATURES_APAGADAS)} />
    )
  )
  fireEvent.keyDown(window, { key: "k", ctrlKey: true })
}
const escribir = async (texto: string) =>
  fireEvent.change(await screen.findByRole("combobox"), { target: { value: texto } })

describe("Índice de ajustes", () => {
  it.each([
    ["logo", "logo"],
    ["impresora", "termico"],
    ["firma", "recepcion"],
    ["horarios", "horarios"],
    ["ARCA", "arca"],
    ["dolar", "moneda"],
    ["cuit", "fiscales"],
  ])("«%s» encuentra %s", (texto, id) => {
    expect(AJUSTES.filter((a) => coincideAjuste(a, texto)).map((a) => a.id)).toContain(id)
  })

  it("cada ajuste con pestaña tiene su tarjeta ahí, y cada tarjeta de Secciones está en el índice", async () => {
    await abrirConfiguracion()
    const enSecciones = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"))
    const pestanas = [...document.querySelectorAll('[role="tab"]')]
    CONFIG_TABS.forEach((t, i) => {
      fireEvent.click(pestanas[i])
      for (const ajuste of AJUSTES.filter((a) => a.tab === t.value)) {
        const panel = document.getElementById(`ajuste-${ajuste.id}`)?.closest('[role="tabpanel"]')
        expect(panel, ajuste.id).toBeTruthy()
        expect(panel, ajuste.id).not.toHaveAttribute("hidden")
      }
    })
    expect(enSecciones.length).toBeGreaterThan(5)
    expect(enSecciones.filter((href) => !AJUSTES.some((a) => a.href === href))).toEqual([])
  })
})

describe("Buscador de Configuración", () => {
  it("cambia de pestaña y lleva a la tarjeta sin salir de la pantalla", async () => {
    await abrirConfiguracion()
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar un ajuste" }), { target: { value: "cuit" } })
    fireEvent.click(screen.getByRole("button", { name: /Datos fiscales y de cobro/ }))

    expect(screen.getByRole("tab", { name: "IVA y ARCA" })).toHaveAttribute("aria-selected", "true")
    await waitFor(() => expect(document.getElementById("ajuste-fiscales")).toHaveFocus())
    expect(push).not.toHaveBeenCalled()
  })

  it("los que son otra pantalla, navegan", async () => {
    await abrirConfiguracion()
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "sucursal" } })
    fireEvent.click(screen.getByRole("button", { name: /Sucursales/ }))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/configuracion/sucursales"))
  })

  it("si no hay nada, lo dice", async () => {
    await abrirConfiguracion()
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "xyzzy" } })
    expect(screen.getByText("No hay ningún ajuste que se llame así.")).toBeInTheDocument()
  })
})

describe("Ajustes en la paleta", () => {
  it("el administrador llega a la tarjeta desde cualquier pantalla", async () => {
    abrirPaleta("ADMIN")
    await escribir("impresora")
    const grupo = await screen.findByRole("group", { name: "Ajustes" })
    fireEvent.click(within(grupo).getByRole("option", { name: /Comprobante térmico/ }))
    expect(push).toHaveBeenCalledWith("/configuracion?tab=comprobantes#ajuste-termico")
  })

  it("sin escribir no aparecen; ARCA solo si el plan y el país lo permiten", async () => {
    disponible = { arca: false, importaciones: false }
    abrirPaleta("ADMIN")
    await screen.findByRole("combobox")
    expect(screen.queryByRole("group", { name: "Ajustes" })).not.toBeInTheDocument()
    await waitFor(() => expect(pedidos).toContain("/api/configuracion/disponible"))
    await escribir("afip")
    expect(screen.queryByRole("option", { name: /Facturación electrónica/ })).not.toBeInTheDocument()
  })

  it.each(["TECNICO", "VENDEDOR"])("%s no los ve ni se consultan", async (role) => {
    abrirPaleta(role)
    await escribir("impresora")
    expect(screen.queryByRole("group", { name: "Ajustes" })).not.toBeInTheDocument()
    expect(pedidos).not.toContain("/api/configuracion/disponible")
  })
})

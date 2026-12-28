/**
 * Si falla la lectura de la configuración no se puede guardar: el formulario
 * quedaba con los valores por defecto y "Guardar" pisaba los datos del negocio
 * (auditoría impeccable 2026-12-23, 1.4).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { ModalProvider } from "@/contexts/modal-context"
import { ConfiguracionForm } from "@/components/configuracion/configuracion-form"
import { RecargosMetodoForm } from "@/components/configuracion/recargos-metodo-form"
import { VocabularioForm } from "@/components/configuracion/vocabulario-form"
import { NotificationSettings } from "@/components/configuracion/notification-settings"
import { PlantillasWhatsappEditor } from "@/components/configuracion/plantillas-whatsapp-editor"
import { TiposDispositivoEditor } from "@/components/configuracion/tipos-dispositivo-editor"
import { RolesPermisos } from "@/components/configuracion/roles-permisos"
import { LabelTemplatesManager } from "@/components/configuracion/label-templates-manager"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/configuracion",
}))

const mockFetch = vi.fn()
global.fetch = mockFetch as unknown as typeof fetch

const CONFIG = {
  nombreEmpresa: "Taller Test",
  telefono: "3515551234",
  pais: "AR",
  moneda: "ARS",
  zonaHoraria: "America/Argentina/Buenos_Aires",
  garantiaDiasDefault: 30,
  ivaRegimen: "EXENTO",
}

/** Rutas que fallan con 500; el resto responde `CONFIG`. */
let caidas = new Set<string>()
const falla = { ok: false, status: 500, json: async () => ({ error: "Error" }) }

const puts = () => mockFetch.mock.calls.filter(([, init]) => init?.method === "PUT")
const montar = (nodo: React.ReactNode) =>
  render(
    <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false }}>
      <ModalProvider>{nodo}</ModalProvider>
    </SWRConfig>
  )

beforeEach(() => {
  vi.clearAllMocks()
  caidas = new Set()
  mockFetch.mockImplementation(async (url: string) =>
    caidas.has(url.split("?")[0]) ? falla : { ok: true, status: 200, json: async () => CONFIG }
  )
})

describe("Configuración: falla la lectura", () => {
  it("muestra el error en lugar del formulario y no deja guardar", async () => {
    caidas.add("/api/configuracion")
    montar(<ConfiguracionForm initialTab="empresa" />)

    expect((await screen.findAllByText("No pudimos cargar la configuración")).length).toBeGreaterThan(0)
    expect(screen.queryByLabelText("Nombre de la Empresa")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Guardar cambios/ })).not.toBeInTheDocument()
    expect(puts()).toHaveLength(0)
  })

  it("Reintentar trae los datos reales", async () => {
    caidas.add("/api/configuracion")
    montar(<ConfiguracionForm initialTab="empresa" />)
    const reintentar = (await screen.findAllByRole("button", { name: "Reintentar" }))[0]

    caidas.clear()
    fireEvent.click(reintentar)

    expect(await screen.findByLabelText("Nombre de la Empresa")).toHaveValue("Taller Test")
    expect(screen.getByRole("button", { name: /Guardar cambios/ })).toBeEnabled()
  })

  it("si no se pudo leer una tarjeta con ruta propia, muestra el error en esa tarjeta", async () => {
    caidas.add("/api/configuracion/garantias")
    montar(<ConfiguracionForm initialTab="comprobantes" />)

    expect(await screen.findByText("No pudimos cargar la configuración de garantías")).toBeVisible()
    expect(screen.queryByLabelText(/Términos de garantía/)).not.toBeInTheDocument()
    expect(screen.getByLabelText("Validez por defecto (días)")).toBeVisible()
  })
})

describe("Tarjetas de configuración: falla la lectura", () => {
  it.each([
    ["recargos", <RecargosMetodoForm key="r" />, "/api/configuracion/recargos-metodo", "No pudimos cargar los recargos"],
    ["vocabulario", <VocabularioForm key="v" />, "/api/configuracion", "No pudimos cargar el vocabulario"],
    ["avisos", <NotificationSettings key="n" />, "/api/notificaciones/config", "No pudimos cargar los avisos"],
    ["plantillas de WhatsApp", <PlantillasWhatsappEditor key="p" />, "/api/notificaciones/config", "No pudimos cargar las plantillas"],
  ])("%s: error a la vista y sin botón de guardar", async (_nombre, nodo, ruta, titulo) => {
    caidas.add(ruta)
    montar(nodo)
    expect(await screen.findByText(titulo)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Guardar/ })).not.toBeInTheDocument()
  })

  it("tipos de equipo: el error no se lee como una lista vacía", async () => {
    caidas.add("/api/tipos-dispositivo")
    montar(<TiposDispositivoEditor />)
    expect(await screen.findByText(/^No pudimos cargar los tipos/)).toBeInTheDocument()
    expect(screen.queryByText(/No hay tipos/)).not.toBeInTheDocument()
  })

  it("roles: ni el equipo vacío ni los permisos en blanco", async () => {
    caidas.add("/api/usuarios")
    caidas.add("/api/configuracion")
    montar(<RolesPermisos allowEdit />)
    expect(await screen.findByText("No pudimos cargar el equipo")).toBeInTheDocument()
    expect(await screen.findByText("No pudimos cargar los permisos")).toBeInTheDocument()
    expect(screen.queryByText("Todavía no hay nadie más")).not.toBeInTheDocument()
  })

  it("etiquetas: el error no se lee como 'Sin plantillas'", async () => {
    caidas.add("/api/label-templates")
    montar(<LabelTemplatesManager />)
    await waitFor(() => expect(screen.getByText("No pudimos cargar las plantillas")).toBeInTheDocument())
    expect(screen.queryByText(/Sin plantillas/)).not.toBeInTheDocument()
  })
})

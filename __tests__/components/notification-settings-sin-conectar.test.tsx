/** Con los avisos de WhatsApp prendidos y sin WhatsApp conectado no sale ninguno: hay que decirlo. */
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { NotificationSettings } from "@/components/configuracion/notification-settings"

vi.mock("@/hooks/use-textos-equipo", () => ({ useTextosEquipo: () => ({ equipo: "equipo", el: "el equipo", g: (a: string) => a }) }))

function montar(cambios: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ notificacionesEmail: true, notificacionesWhatsapp: true, diasRecordatorio: 3, notifStockBajo: true, avisosEstadoOmitidos: [], ...cambios }),
    })),
  )
  render(<NotificationSettings />)
}

describe("Configuración de avisos: WhatsApp sin conectar", () => {
  it("avisa que no salen solos y lleva a conectarlo", async () => {
    montar({ whatsappConectado: false })
    expect(await screen.findByText(/no salen solos/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Conectar WhatsApp" })).toHaveAttribute("href", "/configuracion/whatsapp")
  })

  it.each([
    ["conectado", { whatsappConectado: true }],
    ["si no se pudo averiguar", { whatsappConectado: null }],
    ["con los avisos apagados", { whatsappConectado: false, notificacionesWhatsapp: false }],
  ])("%s no muestra el aviso", async (_caso, cambios) => {
    montar(cambios)
    await screen.findByLabelText("WhatsApp")
    expect(screen.queryByText(/no salen solos/)).not.toBeInTheDocument()
  })
})

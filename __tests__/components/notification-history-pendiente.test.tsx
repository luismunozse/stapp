/**
 * Un aviso de WhatsApp que STApp preparó y no pudo mandar (el taller no conectó su WhatsApp) se
 * mostraba como "Fallido", sin forma de mandarlo.
 */
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { NotificationHistory } from "@/components/ordenes/notification-history"

vi.mock("@/contexts/currency-context", () => ({ useCurrency: () => ({ formatDateTime: (s: string) => s }) }))

const aviso = (id: string, estado: string, createdAt: string, whatsappUrl: string | null = null) => ({
  id, tipo: "CAMBIO_ESTADO", canal: "WHATSAPP", estado, destinatario: "3515551234", created_at: createdAt, whatsappUrl,
})

function mostrar(avisos: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({ ok: true, json: async () => (url.includes("/eventos") ? [] : avisos) })),
  )
  render(<NotificationHistory ordenId="o1" />)
}

describe("Historial de la orden: avisos sin enviar", () => {
  it("dice que falta enviarlo y ofrece mandarlo", async () => {
    mostrar([aviso("n1", "PENDIENTE", "2026-12-27T10:00:00Z", "https://wa.me/549351?text=hola")])
    expect(await screen.findByText("No salió solo")).toBeInTheDocument()
    expect(screen.queryByText("Fallido")).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Enviar por WhatsApp/ })).toHaveAttribute("href", "https://wa.me/549351?text=hola")
  })

  it("solo ofrece mandar el último: los anteriores hablan de un estado que ya pasó", async () => {
    mostrar([
      aviso("n1", "PENDIENTE", "2026-12-25T10:00:00Z", "https://wa.me/1?text=viejo"),
      aviso("n2", "PENDIENTE", "2026-12-27T10:00:00Z", "https://wa.me/1?text=nuevo"),
    ])
    expect(await screen.findAllByText("No salió solo")).toHaveLength(2)
    expect(screen.getAllByRole("link", { name: /Enviar por WhatsApp/ }).map((a) => a.getAttribute("href"))).toEqual(["https://wa.me/1?text=nuevo"])
  })

  it("muestra cuándo se preparó cada aviso", async () => {
    mostrar([aviso("n1", "ENVIADO", "2026-12-27T10:00:00Z")])
    expect(await screen.findByText("2026-12-27T10:00:00Z")).toBeInTheDocument()
  })

  it("uno que falló de verdad sigue diciendo Fallido", async () => {
    mostrar([aviso("n1", "FALLIDO", "2026-12-27T10:00:00Z")])
    expect(await screen.findByText("Fallido")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Enviar por WhatsApp/ })).not.toBeInTheDocument()
  })
})

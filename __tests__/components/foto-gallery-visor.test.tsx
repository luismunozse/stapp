/** El visor de fotos era un div encima de la pantalla: Escape no cerraba y Tab seguía por la página de atrás. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn(), showError: vi.fn() }) }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => (k === "equipo" ? "Equipo" : k),
  useCurrency: () => ({ formatDate: (d: string) => d }),
}))
vi.mock("@/components/fotos/foto-upload", () => ({ FotoUpload: () => null }))

import { FotoGallery } from "@/components/fotos/foto-gallery"

const foto = (id: string, descripcion: string) => ({
  id, descripcion, tipo: "INGRESO", url: `https://x.test/${id}.jpg`, mime: "image/jpeg", createdAt: "2026-12-01",
})

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => [foto("1", "Frente"), foto("2", "Dorso")] })))
})
afterEach(() => vi.unstubAllGlobals())

describe("FotoGallery: visor", () => {
  it("es una ventana con nombre, se cierra con Escape y el foco vuelve a la foto", async () => {
    render(<FotoGallery ordenId="o1" />)
    const miniatura = (await screen.findByAltText("Frente")).closest<HTMLElement>('[role="button"]')!
    miniatura.focus()
    fireEvent.click(miniatura)

    const visor = await screen.findByRole("dialog", { name: "Foto 1 de 2" })
    expect(visor.contains(document.activeElement)).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Foto siguiente" }))
    expect(screen.getByRole("dialog", { name: "Foto 2 de 2" })).toBeInTheDocument()

    fireEvent.keyDown(visor, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(document.activeElement).toBe(miniatura)
  })
})

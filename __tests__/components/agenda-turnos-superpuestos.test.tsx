/** Dos turnos a la misma hora se dibujaban uno encima del otro: solo se veía y se podía tocar el de arriba. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { SWRConfig } from "swr"

const sesion = vi.hoisted(() => ({ data: { user: { role: "ADMIN" } }, status: "authenticated" }))
vi.mock("next-auth/react", () => ({ useSession: () => sesion }))
vi.mock("@/contexts/currency-context", () => ({ useCurrency: () => ({ rubro: "CELULARES" }) }))
vi.mock("@/components/agenda/turno-form-dialog", () => ({ TurnoFormDialog: () => null }))
vi.mock("@/components/agenda/turno-detail-sheet", () => ({ TurnoDetailSheet: () => null }))

import { AgendaView } from "@/components/agenda/agenda-view"

const a = (hora: number, min = 0) => {
  const d = new Date()
  d.setHours(hora, min, 0, 0)
  return d.toISOString()
}
const turno = (id: string, nombre: string, inicio: string, fin: string) => ({
  id, inicio, fin, estado: "agendado", tipo: "retiro", cliente: { id: `c-${id}`, nombre },
})

beforeEach(() => {
  const turnos = [
    turno("1", "Ana", a(9), a(10)),
    turno("2", "Beto", a(9), a(10)),
    turno("3", "Caro", a(15), a(16)),
  ]
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    ({ ok: true, status: 200, json: async () => (String(url).startsWith("/api/turnos") ? { turnos } : []) }) as Response
  ))
})
afterEach(() => vi.unstubAllGlobals())

describe("Agenda: turnos superpuestos", () => {
  it("en Día y en Semana quedan lado a lado; el que no se pisa usa todo el ancho", async () => {
    render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><AgendaView /></SWRConfig>)
    fireEvent.click(screen.getByRole("button", { name: "Día" }))
    const bloque = (nombre: string) => screen.getByText(nombre).closest("button")!
    await screen.findByText("Ana")
    expect(bloque("Ana").style.left).not.toBe(bloque("Beto").style.left)
    expect(bloque("Ana").style.width).toContain("50%")
    expect(bloque("Caro").style.width).toBe("")

    fireEvent.click(screen.getByRole("button", { name: "Semana" }))
    const alas9 = await screen.findAllByRole("button", { name: /09:00/ })
    expect(alas9).toHaveLength(2)
    expect(new Set(alas9.map((b) => b.style.left)).size).toBe(2)
  })
})

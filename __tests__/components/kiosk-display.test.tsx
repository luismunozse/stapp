import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, act } from "@testing-library/react"
import { KioskDisplay } from "@/components/kiosco/kiosk-display"

const ordenes = (cantidad: number, estado = "RECIBIDO") =>
  Array.from({ length: cantidad }, (_, i) => ({
    id: `${estado}-${i}`, numeroOrden: i + 1, codigoOrden: `${estado}-${i + 1}`, dispositivo: "iPhone",
    tipoDispositivo: "CELULAR", marca: null, estado, fechaIngreso: "2026-12-01T12:00:00Z", clienteNombre: "Ana",
  }))

async function mostrar(lista: unknown[], config: Record<string, unknown> = {}) {
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true,
    json: async () => ({
      kiosk: { name: "TV", config: { auto_refresh_seconds: 3600, ...config } },
      organizacion: { nombre: "Taller", logoUrl: null, colorPrimary: "#3b82f6", colorSecondary: "#1d4ed8" },
      ordenes: lista,
    }),
  })))
  render(<KioskDisplay token="tok" />)
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
}

describe("KioskDisplay — más de una página", () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("sin nada configurado, rota sola", async () => {
    await mostrar(ordenes(20))
    expect(screen.getByText("#RECIBIDO-1")).toBeInTheDocument()
    expect(screen.queryByText("#RECIBIDO-17")).not.toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(screen.getByText("#RECIBIDO-17")).toBeInTheDocument()
  })

  it("si el taller desactivó la rotación no rota, pero dice que hay más", async () => {
    await mostrar(ordenes(20), { auto_paginate_seconds: 0 })
    expect(screen.getByText("Página 1 de 2")).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(screen.getByText("#RECIBIDO-1")).toBeInTheDocument()
  })

  it("con una sola página no habla de páginas", async () => {
    await mostrar(ordenes(3))
    expect(screen.queryByText(/Página/)).not.toBeInTheDocument()
  })

  it.each([[1, "1 orden activa"], [3, "3 órdenes activas"]])("al pie, con %i dice «%s»", async (cantidad, texto) => {
    await mostrar(ordenes(cantidad))
    expect(screen.getByRole("contentinfo")).toHaveTextContent(new RegExp(`· ${texto}$`))
  })

  it("agrupado: lo listo va primero, incluye las sin falla y también rota", async () => {
    await mostrar([...ordenes(30), ...ordenes(1, "SIN_FALLA_DETECTADA"), ...ordenes(1, "REPARADO")], {
      display_mode: "grouped", auto_paginate_seconds: 0,
    })
    expect(screen.getByText("#REPARADO-1")).toBeInTheDocument()
    expect(screen.getByText("#SIN_FALLA_DETECTADA-1")).toBeInTheDocument()
    expect(screen.queryByText("#RECIBIDO-30")).not.toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
    expect(screen.getByText("#RECIBIDO-30")).toBeInTheDocument()
  })
})

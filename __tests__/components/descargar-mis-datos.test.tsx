import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react"

vi.mock("@/lib/csv-export", () => ({ triggerDownload: vi.fn().mockResolvedValue(undefined) }))
const nativo = vi.hoisted(() => ({ value: false }))
vi.mock("@/lib/capacitor", async (original) => ({
  ...(await original<typeof import("@/lib/capacitor")>()),
  isNativePlatform: () => nativo.value,
}))

import { triggerDownload } from "@/lib/csv-export"
import { DescargarMisDatos } from "@/components/configuracion/descargar-mis-datos"

const MB = 1024 * 1024
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const listado = (...pesos: number[]) => ({
  archivos: pesos.length * 10,
  bytes: pesos.reduce((a, b) => a + b, 0) * MB,
  partes: pesos.map((mb, i) => ({ n: i + 1, archivos: 10, bytes: mb * MB })),
})

/** Responde la lista de fotos y, aparte, el ZIP de planillas. */
function servidor(lista: () => Response, planillas: () => Response | Promise<Response> = () => new Response("PK")) {
  const pedir = vi.fn(async (url: RequestInfo | URL) => (String(url).endsWith("/archivos") ? lista() : planillas()))
  vi.stubGlobal("fetch", pedir)
  return pedir
}

const botonDatos = () => screen.getByRole("button", { name: /descargar planillas/i })

describe("DescargarMisDatos", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    nativo.value = false
  })

  it("con varias partes ofrece cada una por separado y dice el peso total", async () => {
    servidor(() => json(listado(95, 98, 90, 80)))
    render(<DescargarMisDatos />)
    const links = await screen.findAllByRole("link", { name: /descargar parte \d de 4/i })
    expect(links.map((l) => l.getAttribute("href"))).toEqual([1, 2, 3, 4].map((n) => `/api/account/export/archivos/parte?n=${n}`))
    expect(screen.getByText(/363 MB/)).toBeInTheDocument()
  })

  it("con una sola parte no habla de partes", async () => {
    servidor(() => json(listado(12)))
    render(<DescargarMisDatos />)
    const link = await screen.findByRole("link", { name: /descargar fotos y archivos/i })
    expect(link.getAttribute("href")).toBe("/api/account/export/archivos/parte?n=1")
    expect(screen.queryByText(/parte 1/i)).toBeNull()
  })

  it("sin fotos lo dice y no ofrece nada para bajar", async () => {
    servidor(() => json(listado()))
    render(<DescargarMisDatos />)
    expect(await screen.findByText(/todavía no tenés fotos ni archivos/i)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /descargar/i })).toBeNull()
  })

  it("si falla la lista lo avisa, deja reintentar y las planillas siguen disponibles", async () => {
    let falla = true
    servidor(() => (falla ? json({ error: "x" }, 500) : json(listado(12))))
    render(<DescargarMisDatos />)
    const reintentar = await screen.findByRole("button", { name: /reintentar/i })
    expect(botonDatos()).toBeEnabled()
    falla = false
    fireEvent.click(reintentar)
    expect(await screen.findByRole("link", { name: /descargar fotos y archivos/i })).toBeInTheDocument()
  })

  it("en la app pide bajar las fotos desde el navegador", async () => {
    nativo.value = true
    const pedir = servidor(() => json(listado(12)))
    render(<DescargarMisDatos />)
    expect(await screen.findByText(/desde el navegador/i)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /descargar/i })).toBeNull()
    expect(pedir).not.toHaveBeenCalled()
  })

  it("baja las planillas con el nombre que manda el servidor", async () => {
    servidor(
      () => json(listado()),
      () => new Response("PK", { headers: { "Content-Disposition": 'attachment; filename="respaldo-taller-uno-2026-12-27.zip"' } })
    )
    render(<DescargarMisDatos />)
    fireEvent.click(botonDatos())
    await waitFor(() => expect(triggerDownload).toHaveBeenCalledWith(expect.anything(), "respaldo-taller-uno-2026-12-27.zip"))
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("si las planillas fallan avisa y no guarda nada", async () => {
    servidor(() => json(listado()), () => json({ error: "Acción no permitida en esta sesión" }, 403))
    render(<DescargarMisDatos />)
    fireEvent.click(botonDatos())
    expect(await screen.findByRole("alert")).toHaveTextContent("Acción no permitida en esta sesión")
    expect(triggerDownload).not.toHaveBeenCalled()
    expect(botonDatos()).toBeEnabled()
  })

  it("un segundo clic mientras baja no pide el archivo dos veces", async () => {
    let terminar!: (r: Response) => void
    const pedir = servidor(() => json(listado()), () => new Promise<Response>((r) => (terminar = r)))
    render(<DescargarMisDatos />)
    const boton = botonDatos()
    act(() => {
      boton.click()
      boton.click()
    })
    await waitFor(() => expect(pedir.mock.calls.filter(([u]) => String(u) === "/api/account/export")).toHaveLength(1))
    terminar(new Response("PK"))
    await waitFor(() => expect(triggerDownload).toHaveBeenCalledTimes(1))
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"

const taller = (nombreEmpresa: string) => ({ hasLogo: true, logoUrl: `https://example.com/${nombreEmpresa}.png`, nombreEmpresa })
const responder = (data: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => data }))
const nunca = () => vi.fn(() => new Promise(() => {}))
const cargando = (c: HTMLElement) => c.querySelector(".animate-pulse") !== null

let BusinessLogo: typeof import("@/components/shared/business-logo").BusinessLogo

describe("BusinessLogo recuerda el logo del taller entre pantallas", () => {
  beforeEach(async () => {
    vi.resetModules()
    ;({ BusinessLogo } = await import("@/components/shared/business-logo"))
    vi.stubGlobal("fetch", responder(taller("GuruTech")))
  })
  afterEach(() => vi.unstubAllGlobals())

  const primeraVez = async (org?: string) => {
    const r = render(<BusinessLogo recordarPara={org} />)
    await screen.findByText("GuruTech")
    r.unmount()
  }

  it("al volver a montarse lo muestra enseguida, sin el bloque gris", async () => {
    await primeraVez("org1")
    vi.stubGlobal("fetch", nunca())
    const { container } = render(<BusinessLogo recordarPara="org1" />)
    expect(cargando(container)).toBe(false)
    expect(screen.getByText("GuruTech")).toBeInTheDocument()
  })

  it("si cambió el logo, lo actualiza solo", async () => {
    await primeraVez("org1")
    vi.stubGlobal("fetch", responder(taller("Nuevo")))
    render(<BusinessLogo recordarPara="org1" />)
    expect(await screen.findByText("Nuevo")).toBeInTheDocument()
  })

  it("no muestra el de otro taller", async () => {
    await primeraVez("org1")
    vi.stubGlobal("fetch", nunca())
    const { container } = render(<BusinessLogo recordarPara="org2" />)
    expect(cargando(container)).toBe(true)
    expect(screen.queryByText("GuruTech")).toBeNull()
  })

  it("sin taller (ingreso) no recuerda nada", async () => {
    await primeraVez()
    vi.stubGlobal("fetch", nunca())
    expect(cargando(render(<BusinessLogo />).container)).toBe(true)
  })

  it.each([
    ["sin conexión", vi.fn(async () => { throw new Error("sin red") })],
    ["con un error del servidor", responder({ error: "x" }, false)],
  ])("%s conserva el recordado", async (_n, fallo) => {
    await primeraVez("org1")
    vi.stubGlobal("fetch", fallo)
    render(<BusinessLogo recordarPara="org1" />)
    await waitFor(() => expect(fallo).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByText("GuruTech")).toBeInTheDocument()
  })

  it("si falla la primera vez muestra el de STApp", async () => {
    vi.stubGlobal("fetch", responder({ error: "x" }, false))
    const { container } = render(<BusinessLogo recordarPara="org1" />)
    await waitFor(() => expect(cargando(container)).toBe(false))
    expect(container.textContent).toContain("STApp")
  })
})

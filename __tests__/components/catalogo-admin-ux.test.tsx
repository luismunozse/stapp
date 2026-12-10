import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn().mockResolvedValue("data:image/png;base64,xx") } }))
vi.mock("@/components/catalogo/catalogo-stats-card", () => ({ CatalogoStatsCard: () => null }))
vi.mock("@/lib/capacitor", () => ({ isNativePlatform: () => false }))
const subirImagenCatalogo = vi.fn()
vi.mock("@/lib/catalogo/upload-imagen", () => ({
  subirImagenCatalogo: (...a: unknown[]) => subirImagenCatalogo(...a),
  dataUrlAFile: vi.fn(),
}))

import { CatalogoCompartirTab } from "@/components/catalogo/catalogo-compartir-tab"
import { CatalogoEstadoCard } from "@/components/catalogo/catalogo-estado-card"
import { CatalogoPrimerosPasos } from "@/components/catalogo/catalogo-primeros-pasos"

const baseConfig = { slug: "t", titulo: "Taller T", descripcion: null, color_primary: "#111111", whatsapp: null, banner_url: null, activo: true, trust_badges: [] }

function stubFetch() {
  const f = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => ({
    ok: true,
    json: async () => ({
      url: "https://x.test/catalogo/t",
      config: init?.method === "PUT" ? { ...baseConfig, ...JSON.parse(String(init.body)) } : baseConfig,
    }),
  }))
  vi.stubGlobal("fetch", f)
  return f
}
const puts = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls.filter((c) => c[1]?.method === "PUT").map((c) => JSON.parse(String(c[1].body)))

describe("catálogo — foto de portada", () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it("la portada se guarda sola al elegirla, sin tocar Guardar (antes parecía que no cambiaba)", async () => {
    const f = stubFetch()
    subirImagenCatalogo.mockResolvedValue("https://cdn.test/banner.jpg")
    const onConfigChange = vi.fn()
    render(<CatalogoCompartirTab onConfigChange={onConfigChange} />)
    await screen.findByText("Foto de portada")

    const input = screen.getAllByTestId("foto-picker-galeria")[0] as HTMLInputElement
    const file = new File(["x"], "portada.jpg", { type: "image/jpeg" })
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => expect(puts(f)).toEqual([{ banner_url: "https://cdn.test/banner.jpg" }]))
    expect(subirImagenCatalogo).toHaveBeenCalledWith(file, "banner")
    await waitFor(() => expect(onConfigChange).toHaveBeenCalled())
    expect(await screen.findByAltText(/foto de portada del catálogo/i)).toHaveAttribute("src", "https://cdn.test/banner.jpg")
  })

  it("si la subida falla no se guarda nada", async () => {
    const f = stubFetch()
    subirImagenCatalogo.mockRejectedValue(new Error("La foto es demasiado pesada"))
    render(<CatalogoCompartirTab />)
    await screen.findByText("Foto de portada")
    fireEvent.change(screen.getAllByTestId("foto-picker-galeria")[0], {
      target: { files: [new File(["x"], "p.jpg", { type: "image/jpeg" })] },
    })
    await waitFor(() => expect(subirImagenCatalogo).toHaveBeenCalled())
    expect(puts(f)).toEqual([])
  })
})

describe("catálogo — encabezado de estado", () => {
  afterEach(cleanup)
  const base = { url: "https://x.test/catalogo/t", slug: "t", titulo: "Taller T", tieneProductos: true, publicando: false }

  it("sin publicar ofrece publicarlo y no muestra los botones de compartir", () => {
    const onPublicar = vi.fn()
    render(<CatalogoEstadoCard {...base} activo={false} onPublicar={onPublicar} />)
    fireEvent.click(screen.getByRole("button", { name: /publicar catálogo/i }))
    expect(onPublicar).toHaveBeenCalled()
    expect(screen.queryByText(/compartir por whatsapp/i)).toBeNull()
  })

  it("publicado deja compartir por WhatsApp con el link del catálogo en el mensaje", () => {
    render(<CatalogoEstadoCard {...base} activo onPublicar={vi.fn()} />)
    const link = screen.getByRole("link", { name: /compartir por whatsapp/i })
    expect(decodeURIComponent(link.getAttribute("href")!)).toContain("https://x.test/catalogo/t")
    expect(link.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/\?text=/)
  })
})

describe("catálogo — primeros pasos", () => {
  afterEach(cleanup)
  const paso = (id: string, hecho: boolean, onAccion = vi.fn()) => ({ id, titulo: `Paso ${id}`, ayuda: `Ayuda ${id}`, hecho, accion: `Ir ${id}`, onAccion })

  it("muestra el avance y solo la ayuda del próximo paso pendiente", () => {
    const onAccion = vi.fn()
    render(<CatalogoPrimerosPasos pasos={[paso("a", true), paso("b", false, onAccion), paso("c", false)]} />)
    expect(screen.getByText("1 de 3")).toBeInTheDocument()
    expect(screen.getByText("Ayuda b")).toBeInTheDocument()
    expect(screen.queryByText("Ayuda c")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /ir b/i }))
    expect(onAccion).toHaveBeenCalled()
  })

  it("desaparece cuando está todo hecho", () => {
    const { container } = render(<CatalogoPrimerosPasos pasos={[paso("a", true), paso("b", true)]} />)
    expect(container).toBeEmptyDOMElement()
  })
})

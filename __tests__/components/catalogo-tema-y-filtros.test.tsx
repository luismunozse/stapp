import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { TemaClaro } from "@/components/catalogo-public/tema-claro"
import { CatalogoFilters } from "@/components/catalogo-public/catalogo-filters"

afterEach(() => {
  document.documentElement.classList.remove("dark")
  vi.unstubAllGlobals()
})

describe("TemaClaro", () => {
  it("saca el modo oscuro mientras está el catálogo y lo devuelve al salir", () => {
    document.documentElement.classList.add("dark")
    const { unmount } = render(<TemaClaro />)
    expect(document.documentElement).not.toHaveClass("dark")
    unmount()
    expect(document.documentElement).toHaveClass("dark")
  })

  it("si no estaba en oscuro, al salir tampoco lo deja", () => {
    const { unmount } = render(<TemaClaro />)
    unmount()
    expect(document.documentElement).not.toHaveClass("dark")
  })
})

function dibujarFiltros(pantallaAncha: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: pantallaAncha, media: query, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  }))
  render(
    <CatalogoFilters
      search="" onSearch={vi.fn()} catalogoSlug="taller" categorias={[]} categoriaActiva={null} onCategoria={vi.fn()}
      sort="recomendados" onSort={vi.fn()} tags={["Samsung"]} tagsActivos={["Samsung"]} onToggleTag={vi.fn()}
      precioMin={0} precioMax={0} precioRange={[0, 0]} onPrecioRange={vi.fn()} soloDisponibles={false}
      onSoloDisponibles={vi.fn()} brandColor="#2563eb" formatPrecio={(n) => `$${n}`} hasActiveFilters={false}
      onClearFilters={vi.fn()}
    />
  )
  fireEvent.click(screen.getByRole("button", { name: "Filtros" }))
}

describe("CatalogoFilters", () => {
  it("en pantalla ancha abre el panel sin tapar la página con el fondo de la hoja", () => {
    dibujarFiltros(true)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Filtros" })).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: "Samsung" })).toHaveAttribute("aria-pressed", "true")
  })

  it("en el celular abre la hoja", () => {
    dibujarFiltros(false)
    expect(screen.getByRole("dialog", { name: /Filtros/ })).toBeInTheDocument()
  })
})

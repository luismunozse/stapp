import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, act } from "@testing-library/react"
import { ListaAnimada } from "@/components/ui/lista-animada"
import { DataTable } from "@/components/ui/data-table"
import { Avisos } from "@/components/shared/avisos"

const props = vi.hoisted(() => ({ tema: "" }))
vi.mock("sonner", () => ({ Toaster: ({ theme }: { theme: string }) => { props.tema = theme; return null } }))

type Animacion = { el: Element; onfinish?: () => void }
let animaciones: Animacion[]
const matchMedia = window.matchMedia

beforeEach(() => {
  animaciones = []
  Element.prototype.animate = function (this: Element) {
    const a: Animacion = { el: this }
    animaciones.push(a)
    return a as unknown as Animation
  }
})
afterEach(() => {
  delete (Element.prototype as { animate?: unknown }).animate
  window.matchMedia = matchMedia
})

const lista = (ids: string[]) => (
  <ListaAnimada ids={ids}>{ids.map((id) => <div key={id} id={id}>{id}</div>)}</ListaAnimada>
)
const textos = (c: HTMLElement) => [...c.firstElementChild!.children].map((e) => e.textContent)
const fantasmas = (c: HTMLElement) => [...c.querySelectorAll("[data-fila-saliente]")]

describe("ListaAnimada", () => {
  it("no anima la carga inicial", () => {
    const { rerender } = render(lista([]))
    rerender(lista(["a", "b"]))
    expect(animaciones).toHaveLength(0)
  })

  it("lo nuevo entra animado y lo demás queda quieto", () => {
    const { rerender } = render(lista(["a", "b"]))
    rerender(lista(["n", "a", "b"]))
    expect(animaciones.map((a) => a.el.textContent)).toEqual(["n"])
  })

  it("lo borrado se desvanece en su lugar, sin poder tocarse, y después se va", () => {
    const { container, rerender } = render(lista(["a", "b", "c"]))
    rerender(lista(["a", "c"]))
    expect(textos(container)).toEqual(["a", "b", "c"])
    const [f] = fantasmas(container)
    expect(f).toHaveAttribute("inert")
    expect(f).toHaveAttribute("aria-hidden", "true")
    expect(f).not.toHaveAttribute("id")
    animaciones[0].onfinish!()
    expect(textos(container)).toEqual(["a", "c"])
  })

  it("soporta otro cambio mientras una fila se está yendo", () => {
    const { container, rerender } = render(lista(["a", "b", "c", "d"]))
    rerender(lista(["a", "c", "d"]))
    rerender(lista(["a", "d"]))
    animaciones.forEach((a) => a.onfinish?.())
    expect(textos(container)).toEqual(["a", "d"])
  })

  it.each([
    ["otra página", ["x", "y"]],
    ["un filtro que saca muchas", ["a"]],
  ])("%s no anima", (_n, ids) => {
    const { container, rerender } = render(lista(["a", "b", "c", "d", "e"]))
    rerender(lista(ids))
    expect(animaciones).toHaveLength(0)
    expect(textos(container)).toEqual(ids)
  })

  it("con movimiento reducido no anima ni deja copias", () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") })) as unknown as typeof window.matchMedia
    const { container, rerender } = render(lista(["a", "b"]))
    rerender(lista(["a", "n"]))
    expect(animaciones).toHaveLength(0)
    expect(textos(container)).toEqual(["a", "n"])
  })
})

describe("DataTable con filas animadas", () => {
  const tabla = (ids: string[], loading = false) => (
    <DataTable
      data={ids.map((id) => ({ id }))}
      columns={[{ key: "id", header: "Id" }]}
      keyExtractor={(x) => x.id}
      loading={loading}
      expandedKeys={new Set(["a"])}
      renderExpandedRow={() => <span>detalle</span>}
    />
  )

  it("anima la fila correcta aunque haya un detalle desplegado", () => {
    const { container, rerender } = render(tabla(["a", "b", "c"]))
    rerender(tabla(["a", "c"]))
    expect(fantasmas(container).map((f) => f.textContent)).toEqual(["b"])
    animaciones[0].onfinish!()
    expect(screen.queryByText("b")).toBeNull()
  })

  it("al recargar no anima", () => {
    const { rerender } = render(tabla(["a", "b"]))
    rerender(tabla(["a", "b"], true))
    rerender(tabla(["a", "b", "n"]))
    expect(animaciones).toHaveLength(0)
  })
})

describe("Avisos", () => {
  afterEach(() => document.documentElement.classList.remove("dark"))

  it("siguen el tema del panel, también si se cambia con la app abierta", async () => {
    render(<Avisos />)
    expect(props.tema).toBe("light")
    await act(async () => { document.documentElement.classList.add("dark") })
    expect(props.tema).toBe("dark")
  })
})

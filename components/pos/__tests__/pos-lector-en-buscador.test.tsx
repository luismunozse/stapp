// @vitest-environment jsdom
/**
 * El buscador del POS toma el foco solo, así que el lector de código de barras escribe ahí:
 * letras muy rápido y un Enter que llega antes que cualquier resultado de búsqueda.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react"
import { PosTerminal } from "@/components/pos/pos-terminal"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u1", role: "VENDEDOR" } } }),
}))
vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
}))
vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ confirm: vi.fn(), showSuccess: vi.fn(), showError: vi.fn().mockResolvedValue(undefined) }),
}))
const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }))
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => ({ isOnline: true }) }))
vi.mock("@/components/pos/pos-cart", () => ({
  PosCart: (props: any) => <pre data-testid="cart">{JSON.stringify(props.items)}</pre>,
}))
vi.mock("@/components/pos/pos-checkout-dialog", () => ({ PosCheckoutDialog: () => null }))
vi.mock("@/components/pos/pos-held-sales", () => ({ PosHeldSales: () => null }))
vi.mock("@/components/pos/pos-ticket-share", () => ({ PosTicketShare: () => null }))
vi.mock("@/components/pos/pos-devolucion-search", () => ({ PosDevolucionSearch: () => null }))
vi.mock("@/components/ventas/devolucion-form", () => ({ DevolucionForm: () => null }))
vi.mock("@/components/inventario/barcode-scanner", () => ({ BarcodeScanner: () => null }))

const CABLE = { id: "cable", codigo: "REP076", nombre: "Cable", stock: 9, precioVenta: 50 }
const FUNDA = { id: "funda", codigo: "REP077", nombre: "Funda", stock: 9, precioVenta: 80 }
const CELU = { id: "celu", codigo: "CEL1", nombre: "Celular", stock: 3, precioVenta: 900, trackeaSeries: true, diasGarantiaDefault: 90, ivaTasa: 10.5 }

let porCodigo: Record<string, any>
let porTexto: Record<string, any[]>
let codigosPedidos: string[]
/** Deja las respuestas del código en espera hasta soltarlas. */
let enEspera: Array<() => void> | null
let codigoFalla: boolean

beforeEach(() => {
  toastError.mockClear()
  porCodigo = { REP076: CABLE, REP077: FUNDA, CEL1: CELU }
  porTexto = {}
  codigosPedidos = []
  enEspera = null
  codigoFalla = false
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const params = new URL(url, "http://localhost").searchParams
      if (url.startsWith("/api/inventario/barcode")) {
        const code = params.get("code")!
        codigosPedidos.push(code)
        if (enEspera) await new Promise<void>((r) => enEspera!.push(r))
        if (codigoFalla) return { ok: false, status: 500, json: async () => ({}) }
        const item = porCodigo[code]
        return { ok: true, status: 200, json: async () => (item ? { found: true, item } : { found: false, code }) }
      }
      if (url.startsWith("/api/inventario/search")) {
        return { ok: true, status: 200, json: async () => porTexto[params.get("q") ?? ""] ?? [], headers: new Headers() }
      }
      return { ok: false, status: 404, json: async () => ({}), headers: new Headers() }
    })
  )
})

// El terminal monta el buscador dos veces (escritorio y celular): se usa el primero.
const campo = () => screen.getAllByPlaceholderText(/buscar producto/i)[0] as HTMLInputElement
const carrito = (): any[] => JSON.parse(screen.getAllByTestId("cart")[0].textContent || "[]")

/** Escribe como el teclado: cada letra entra donde está el cursor o reemplaza lo seleccionado. */
function escribir(texto: string) {
  const input = campo()
  for (const ch of texto) {
    fireEvent.keyDown(input, { key: ch, code: /\d/.test(ch) ? `Digit${ch}` : `Key${ch}` })
    const { value, selectionStart, selectionEnd } = input
    const desde = selectionStart ?? value.length
    fireEvent.change(input, { target: { value: value.slice(0, desde) + ch + value.slice(selectionEnd ?? desde) } })
  }
}
const enter = () => fireEvent.keyDown(campo(), { key: "Enter", code: "Enter" })
function leer(codigo: string) {
  escribir(codigo)
  enter()
}
async function montar() {
  render(<PosTerminal />)
  await act(async () => {})
  campo().focus()
}

describe("POS: lector de código de barras sobre el buscador", () => {
  it("agrega el producto aunque el Enter llegue antes que la búsqueda, limpia el campo y deja el foco", async () => {
    await montar()
    leer("REP076")

    await waitFor(() => expect(carrito()).toHaveLength(1))
    expect(carrito()[0]).toMatchObject({ inventarioId: "cable", cantidad: 1 })
    expect(codigosPedidos).toEqual(["REP076"])
    await waitFor(() => expect(campo().value).toBe(""))
    expect(document.activeElement).toBe(campo())
  })

  it("un producto con serie entra igual que si se tocara: con series, garantía e IVA", async () => {
    await montar()
    leer("CEL1")
    await waitFor(() => expect(carrito()).toHaveLength(1))
    expect(carrito()[0]).toMatchObject({ trackeaSeries: true, diasGarantia: 90, ivaTasa: 10.5, serieIds: [] })
  })

  it("dos lecturas seguidas, sin esperar la primera, agregan los dos productos", async () => {
    enEspera = []
    await montar()
    leer("REP076")
    leer("REP077")
    await waitFor(() => expect(enEspera!.length).toBeGreaterThan(0))
    const pendientes = enEspera!
    enEspera = null
    pendientes.forEach((r) => r())

    await waitFor(() => expect(carrito()).toHaveLength(2))
    expect(carrito().map((i) => [i.inventarioId, i.cantidad])).toEqual([["cable", 1], ["funda", 1]])
    expect(codigosPedidos).toEqual(["REP076", "REP077"])
    await waitFor(() => expect(campo().value).toBe(""))
  })

  it("dos lecturas del mismo producto suman 2", async () => {
    await montar()
    leer("REP076")
    leer("REP076")
    await waitFor(() => expect(carrito()[0]?.cantidad).toBe(2))
    expect(carrito()).toHaveLength(1)
  })

  it("una lectura a medio escribir no se borra cuando termina la anterior", async () => {
    enEspera = []
    await montar()
    leer("REP076")
    await waitFor(() => expect(enEspera).toHaveLength(1))
    escribir("REP0")
    const [primera] = enEspera!
    enEspera = null
    primera()
    await waitFor(() => expect(carrito()).toHaveLength(1))
    expect(campo().value).toBe("REP0")
    escribir("77")
    enter()
    await waitFor(() => expect(carrito()).toHaveLength(2))
  })

  it("un lector que manda dos Enter no agrega dos unidades", async () => {
    await montar()
    leer("REP076")
    enter()
    await waitFor(() => expect(carrito()).toHaveLength(1))
    await act(async () => {})
    expect(carrito()[0].cantidad).toBe(1)
  })

  it("sin código exacto pero con un único resultado por texto, agrega ese", async () => {
    porTexto = { cable: [CABLE] }
    await montar()
    leer("cable")
    await waitFor(() => expect(carrito()).toHaveLength(1))
    expect(carrito()[0].inventarioId).toBe("cable")
    await waitFor(() => expect(campo().value).toBe(""))
  })

  it("con varios resultados no elige por su cuenta: deja el texto y avisa", async () => {
    porTexto = { REP: [CABLE, FUNDA] }
    await montar()
    leer("REP")
    expect(await screen.findByText(/ningún producto tiene el código “REP”/i)).toBeInTheDocument()
    expect(campo().value).toBe("REP")
    expect(carrito()).toHaveLength(0)
  })

  it("un código que no existe deja el texto, avisa cuál es, y la lectura siguiente lo reemplaza", async () => {
    await montar()
    leer("999888")
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/999888 no está en el inventario/), expect.anything())
    )
    expect(campo().value).toBe("999888")
    expect(carrito()).toHaveLength(0)

    leer("REP076")
    await waitFor(() => expect(carrito()).toHaveLength(1))
    expect(codigosPedidos).toEqual(["999888", "REP076"])
  })

  it("si falla la conexión avisa y deja el texto para reintentar", async () => {
    codigoFalla = true
    await montar()
    leer("REP076")
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/No se pudo buscar el código REP076/), expect.anything())
    )
    expect(campo().value).toBe("REP076")

    codigoFalla = false
    await act(async () => {})
    enter()
    await waitFor(() => expect(carrito()).toHaveLength(1))
  })

  it("sin stock avisa y no agrega", async () => {
    porCodigo.REP076 = { ...CABLE, stock: 0 }
    await montar()
    leer("REP076")
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/"Cable" no tiene stock/), expect.anything())
    )
    expect(carrito()).toHaveLength(0)
  })

  it("el Enter usa lo que está escrito y no los resultados de una búsqueda anterior", async () => {
    porTexto = { cab: [CABLE] }
    await montar()
    escribir("cab")
    await screen.findAllByText("Cable")
    campo().select()
    leer("REP077")
    await waitFor(() => expect(carrito()).toHaveLength(1))
    expect(carrito()[0].inventarioId).toBe("funda")
  })

  describe("al salir del POS", () => {
    /** Temporizadores de la marca "leído" (1,2 s) que siguen vivos. */
    function seguirMarcas() {
      const vivas = new Set<unknown>()
      const armar = globalThis.setTimeout
      const parar = globalThis.clearTimeout
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number, ...a: unknown[]) => {
        const id = armar(fn, ms, ...a)
        if (ms === 1200) vivas.add(id)
        return id
      }) as typeof setTimeout)
      vi.spyOn(globalThis, "clearTimeout").mockImplementation(((id: ReturnType<typeof setTimeout>) => {
        vivas.delete(id)
        parar(id)
      }) as typeof clearTimeout)
      return vivas
    }
    afterEach(() => vi.restoreAllMocks())

    it("no deja corriendo la marca de lectura", async () => {
      const vivas = seguirMarcas()
      const { unmount } = render(<PosTerminal />)
      await act(async () => {})
      campo().focus()
      leer("REP076")
      await waitFor(() => expect(vivas.size).toBe(1))
      unmount()
      expect(vivas.size).toBe(0)
    })

    it.each([["encontrada", false], ["con error", true]])("una lectura %s que responde tarde no hace nada", async (_, falla) => {
      const vivas = seguirMarcas()
      enEspera = []
      codigoFalla = falla
      const { unmount } = render(<PosTerminal />)
      await act(async () => {})
      campo().focus()
      leer("REP076")
      await waitFor(() => expect(enEspera).toHaveLength(1))
      unmount()
      await act(async () => enEspera!.forEach((r) => r()))
      await new Promise((r) => setTimeout(r, 20))
      expect(vivas.size).toBe(0)
      expect(toastError).not.toHaveBeenCalled()
    })
  })
})

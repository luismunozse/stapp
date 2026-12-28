// @vitest-environment jsdom
/**
 * Pantallas que a 360 px quedaban cortadas (revisión del 27/12): el encabezado de las tablas tapaba
 * la primera fila, el conteo dejaba 13 px para el nombre y al recibir una compra la columna
 * "Recibir" caía fuera de la pantalla. jsdom no calcula medidas: se cuida la clase que lo causaba.
 */
import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { SWRConfig } from "swr"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => `$${n}`, rubro: "generico" }),
  useTerminologia: () => (k: string) => k,
}))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ showError: vi.fn(), confirm: vi.fn() }) }))

import { DataTable } from "@/components/ui/data-table"
import { RecibirOCDialog } from "@/components/ordenes-compra/recibir-oc-dialog"
import { ReparacionesExpressDialog } from "@/components/clientes/detalle/reparaciones-express-dialog"
import { TipoDispositivoPicker } from "@/components/ordenes/tipo-dispositivo-picker"

const clases = (el: Element | null) => (el?.className ?? "").split(/\s+/)
const responder = (cuerpo: unknown) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => cuerpo }) as Response))

beforeEach(() => vi.unstubAllGlobals())

describe("celular: tablas y formularios que quedaban cortados", () => {
  it("el encabezado de la tabla no se corre sobre la primera fila", () => {
    const { container } = render(<DataTable data={[{ id: "1" }]} columns={[{ key: "id", header: "N°" }]} keyExtractor={(f) => f.id} />)
    // La tabla vive en una caja con desplazamiento propio: ahí cualquier `top` mayor a 0 la empuja hacia abajo.
    const tops = clases(container.querySelector("thead")).filter((c) => /(^|:)top-/.test(c))
    expect(tops).toEqual(["top-0"])
    expect(readFileSync("components/facturacion/facturacion-list.tsx", "utf8")).not.toMatch(/<thead[^>]*top-\[/)
  })

  it("al recibir una compra, cada producto se apila y dice qué es cada número", async () => {
    responder({ items: [{ id: "a", descripcion: "Flex", inventarioId: null, inventario: null, cantidadPedida: 10, cantidadRecibida: 4, precioUnitario: 1 }] })
    render(<RecibirOCDialog open onOpenChange={vi.fn()} ordenCompraId="o" numeroOC="OC-1" onReceived={vi.fn()} />)
    const campo = await screen.findByLabelText("Cantidad que recibís de Flex")
    expect(clases(campo.closest("tr"))).toContain("max-sm:grid")
    expect(campo.closest("td")).toHaveTextContent("Recibir")
    expect(screen.getByText("10").closest("td")).toHaveTextContent("Pedido")
    expect(screen.getByText("4").closest("td")).toHaveTextContent("Recibido")
  })

  it("en Cargar reparaciones las 12 columnas son solo para pantallas anchas", async () => {
    responder([{ codigo: "C", nombre: "Celular", config: {} }])
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <ReparacionesExpressDialog cliente={{ id: "c", nombre: "Ana" } as any} saldoActual={0} open onOpenChange={vi.fn()} onDone={vi.fn()} />
      </SWRConfig>,
    )
    const fila = (await screen.findByLabelText("Precio")).closest(".grid")
    expect(clases(fila)).toContain("sm:grid-cols-12")
    expect(clases(fila)).not.toContain("grid-cols-12")
  })

  it("el nombre del tipo de equipo se lee entero", () => {
    render(<TipoDispositivoPicker tipos={[{ codigo: "E", nombre: "Electrodoméstico" }]} value="" onChange={vi.fn()} loading={false} />)
    expect(clases(screen.getByText("Electrodoméstico"))).not.toContain("truncate")
  })
})

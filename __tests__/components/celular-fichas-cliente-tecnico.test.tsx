// @vitest-environment jsdom
/**
 * Dos cortes a 360 px vistos en producción el 28/12: los filtros de comisiones ensanchaban toda la
 * ficha del técnico, y los montos de "Debe" y "A favor" se salían de su recuadro en la del cliente.
 */
import { expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/x" }))
vi.mock("swr", () => ({ default: () => ({ data: undefined, error: undefined, isLoading: false, mutate: vi.fn() }) }))
vi.mock("@/hooks/use-subscription", () => ({ useHasFeature: () => ({ hasFeature: true, loading: false }) }))
vi.mock("@/components/layout/app-title", () => ({ AppTitleSync: () => null }))
vi.mock("@/contexts/modal-context", () => ({ useModal: () => ({ confirm: vi.fn() }) }))
vi.mock("@/contexts/currency-context", () => ({
  useTerminologia: () => (k: string) => k,
  useCurrency: () => ({ formatPrice: (n: number) => `$ ${n.toLocaleString("es-AR")},00`, formatDate: (d: string) => d, pais: "AR", timezone: "America/Argentina/Buenos_Aires" }),
}))

import { TecnicoComisiones } from "@/components/tecnicos/tecnico-comisiones"
import { ClienteDetalleHeader } from "@/components/clientes/detalle/cliente-detalle-header"

const clases = (el: Element | null | undefined) => (el?.className ?? "").split(/\s+/)

it("ficha del técnico: los filtros de fecha bajan de renglón y no fijan el ancho en el celular", () => {
  render(<TecnicoComisiones tecnicoId="t" tecnicoNombre="Ana" />)
  const desde = screen.getByLabelText("Desde")
  expect(clases(desde.parentElement!.parentElement)).toContain("flex-wrap")
  expect(clases(desde)).toContain("w-full")
  expect(clases(desde)).not.toContain("w-[150px]")
})

it("ficha del cliente: los montos tienen más lugar que la cantidad de órdenes", () => {
  render(
    <ClienteDetalleHeader
      cliente={{ id: "c", nombre: "Ana", telefono: "11", tipoCliente: "PARTICULAR" } as any}
      resumen={{ debe: 1250000, debeTone: "destructive", aFavor: 1250000, aFavorTone: "info" } as any}
      totalOrdenes={12} onEdit={vi.fn()} onWhatsApp={vi.fn()}
    />,
  )
  const grilla = screen.getByText("Debe").closest(".grid")
  expect(clases(grilla)).toContain("grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]")
  expect(clases(grilla)).toContain("sm:grid-cols-3")
})

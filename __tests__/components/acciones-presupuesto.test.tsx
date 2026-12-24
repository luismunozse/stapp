/** Presupuestos: una acción principal según el estado, y ninguna acción se pierde. */
import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { FileText } from "lucide-react"
import {
  AccionesPresupuesto,
  repartirAcciones,
  type AccionPresupuesto,
  type IdAccionPresupuesto,
} from "@/components/cotizaciones/acciones-presupuesto"

const accion = (id: IdAccionPresupuesto, extra: Partial<AccionPresupuesto> = {}): AccionPresupuesto => ({
  id, label: id, icono: FileText, onClick: vi.fn(), ...extra,
})
const TODAS: IdAccionPresupuesto[] = [
  "whatsapp", "email", "link", "pdf", "editar", "recotizar", "aprobar", "venta", "orden", "turno", "vincular", "duplicar", "plantilla", "rechazar", "eliminar",
]
const reparto = (estado: string, ids: IdAccionPresupuesto[], tieneTelefono = true) => {
  const { principal, secundaria } = repartirAcciones(estado, ids.map((id) => accion(id)), tieneTelefono)
  return [principal?.id, secundaria?.id]
}

describe("repartirAcciones", () => {
  it("un borrador se manda por el canal que el cliente tiene", () => {
    expect(reparto("BORRADOR", ["whatsapp", "email", "editar", "pdf"])).toEqual(["whatsapp", "editar"])
    expect(reparto("BORRADOR", ["whatsapp", "email", "editar", "pdf"], false)).toEqual(["email", "editar"])
  })

  it("sin email del cliente no ofrece un envío imposible", () => {
    const acciones = [accion("whatsapp"), accion("email", { imposible: true }), accion("editar")]
    expect(repartirAcciones("BORRADOR", acciones, false).principal?.id).toBe("whatsapp")
  })

  it("uno enviado se aprueba; el pedido del catálogo va directo a venta", () => {
    expect(reparto("ENVIADA", ["whatsapp", "aprobar", "rechazar", "pdf"])).toEqual(["aprobar", "whatsapp"])
    expect(reparto("ENVIADA", ["whatsapp", "aprobar", "venta", "pdf"])).toEqual(["venta", "aprobar"])
  })

  it("uno aceptado se convierte y, si ya se convirtió, se mira", () => {
    expect(reparto("ACEPTADA", ["pdf", "orden", "duplicar"])).toEqual(["orden", "pdf"])
    expect(reparto("ACEPTADA", ["pdf", "duplicar"])).toEqual(["pdf", "duplicar"])
  })
})

describe("AccionesPresupuesto", () => {
  it.each([false, true])("compacto=%s: a la vista hay dos como mucho y todas se pueden usar", (compacto) => {
    const acciones = TODAS.map((id) => accion(id))
    render(<AccionesPresupuesto estado="ENVIADA" numero="P-1" acciones={acciones} tieneTelefono compacto={compacto} />)
    expect(screen.getAllByRole("button")).toHaveLength(compacto ? 2 : 3)
    fireEvent.click(screen.getByRole("button", { name: "Más acciones de P-1" }))
    for (const a of acciones) expect(screen.getByRole("button", { name: a.label })).toBeInTheDocument()
  })

  it("elegir una del menú la ejecuta y lo cierra", async () => {
    const duplicar = accion("duplicar")
    render(<AccionesPresupuesto estado="ENVIADA" numero="P-1" acciones={[accion("aprobar"), duplicar]} tieneTelefono />)
    fireEvent.click(screen.getByRole("button", { name: "Más acciones de P-1" }))
    fireEvent.click(screen.getByRole("button", { name: "duplicar" }))
    expect(duplicar.onClick).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole("button", { name: "duplicar" })).not.toBeInTheDocument())
  })
})

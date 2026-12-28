// __tests__/components/orden-estado-card.test.tsx
import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { OrdenEstadoCard } from "@/components/ordenes/orden-estado-card"
import type { EstadoOrden } from "@/types"

// Noon UTC anchor, as stored by the API (DEFAULT_TIMEZONE is Buenos Aires).
const PROMETIDA_ISO = "2030-03-15T12:00:00.000Z"

function renderCard(
  props: Partial<React.ComponentProps<typeof OrdenEstadoCard>> = {},
) {
  return render(
    <OrdenEstadoCard
      estado={"EN_REPARACION" as EstadoOrden}
      fechaIngreso="2030-03-01T12:00:00.000Z"
      fechaPrometida={PROMETIDA_ISO}
      updating={false}
      onUpdateEstado={vi.fn()}
      onUpdateFechaPrometida={vi.fn().mockResolvedValue(true)}
      {...props}
    />,
  )
}

describe("OrdenEstadoCard — fecha prometida editable", () => {
  it("muestra el botón de editar cuando la orden está activa y hay handler", () => {
    renderCard()
    expect(screen.getByRole("button", { name: "Editar fecha prometida" })).toBeInTheDocument()
  })

  it("no muestra el botón en estado terminal (ENTREGADO)", () => {
    renderCard({ estado: "ENTREGADO" as EstadoOrden })
    expect(screen.queryByRole("button", { name: "Editar fecha prometida" })).not.toBeInTheDocument()
  })

  it("no muestra el botón sin handler", () => {
    renderCard({ onUpdateFechaPrometida: undefined })
    expect(screen.queryByRole("button", { name: "Editar fecha prometida" })).not.toBeInTheDocument()
  })

  it("sin fecha y editable: ofrece 'Agregar'", () => {
    renderCard({ fechaPrometida: null })
    expect(screen.getByText("Prometida")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Agregar" })).toBeInTheDocument()
  })

  it("sin fecha y no editable: no renderiza la fila", () => {
    renderCard({ fechaPrometida: null, onUpdateFechaPrometida: undefined })
    expect(screen.queryByText("Prometida")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Agregar" })).not.toBeInTheDocument()
  })

  it("precarga el input con el día en la zona horaria del taller", () => {
    renderCard()
    fireEvent.click(screen.getByRole("button", { name: "Editar fecha prometida" }))
    expect(screen.getByLabelText("Fecha prometida")).toHaveValue("2030-03-15")
  })

  it("precarga el día de la zona del taller aunque difiera del día UTC", () => {
    // 01:00 UTC del 15 = 22:00 del 14 en Buenos Aires: cortar el ISO daría el 15.
    renderCard({ fechaPrometida: "2030-03-15T01:00:00.000Z" })
    fireEvent.click(screen.getByRole("button", { name: "Editar fecha prometida" }))
    expect(screen.getByLabelText("Fecha prometida")).toHaveValue("2030-03-14")
  })

  it("Guardar llama al handler con YYYY-MM-DD", async () => {
    const onUpdate = vi.fn().mockResolvedValue(true)
    renderCard({ onUpdateFechaPrometida: onUpdate })
    fireEvent.click(screen.getByRole("button", { name: "Editar fecha prometida" }))
    fireEvent.change(screen.getByLabelText("Fecha prometida"), { target: { value: "2030-04-02" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith("2030-04-02"))
    await waitFor(() => expect(screen.queryByLabelText("Fecha prometida")).not.toBeInTheDocument())
  })

  it("Guardar con el input vacío llama al handler con null", async () => {
    const onUpdate = vi.fn().mockResolvedValue(true)
    renderCard({ onUpdateFechaPrometida: onUpdate })
    fireEvent.click(screen.getByRole("button", { name: "Editar fecha prometida" }))
    fireEvent.change(screen.getByLabelText("Fecha prometida"), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(null))
  })

  it("Quitar llama al handler con null", async () => {
    const onUpdate = vi.fn().mockResolvedValue(true)
    renderCard({ onUpdateFechaPrometida: onUpdate })
    fireEvent.click(screen.getByRole("button", { name: "Editar fecha prometida" }))
    fireEvent.click(screen.getByRole("button", { name: "Quitar" }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(null))
  })

  it("'Quitar' no aparece cuando no hay fecha", () => {
    renderCard({ fechaPrometida: null })
    fireEvent.click(screen.getByRole("button", { name: "Agregar" }))
    expect(screen.queryByRole("button", { name: "Quitar" })).not.toBeInTheDocument()
  })

  it("Cancelar cierra sin llamar al handler", () => {
    const onUpdate = vi.fn().mockResolvedValue(true)
    renderCard({ onUpdateFechaPrometida: onUpdate })
    fireEvent.click(screen.getByRole("button", { name: "Editar fecha prometida" }))
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    expect(onUpdate).not.toHaveBeenCalled()
    expect(screen.queryByLabelText("Fecha prometida")).not.toBeInTheDocument()
  })

  it("Escape cancela sin llamar al handler", () => {
    const onUpdate = vi.fn().mockResolvedValue(true)
    renderCard({ onUpdateFechaPrometida: onUpdate })
    fireEvent.click(screen.getByRole("button", { name: "Editar fecha prometida" }))
    fireEvent.keyDown(screen.getByLabelText("Fecha prometida"), { key: "Escape" })
    expect(onUpdate).not.toHaveBeenCalled()
    expect(screen.queryByLabelText("Fecha prometida")).not.toBeInTheDocument()
  })

  it("si el handler devuelve false el editor queda abierto", async () => {
    const onUpdate = vi.fn().mockResolvedValue(false)
    renderCard({ onUpdateFechaPrometida: onUpdate })
    fireEvent.click(screen.getByRole("button", { name: "Editar fecha prometida" }))
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalled())
    expect(screen.getByLabelText("Fecha prometida")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("button", { name: "Guardar" })).toBeEnabled())
  })
})

describe("OrdenEstadoCard — acción principal y más estados", () => {
  it("muestra el paso siguiente como botón y lo aplica", () => {
    const onUpdateEstado = vi.fn()
    renderCard({ estado: "EN_REPARACION" as EstadoOrden, onUpdateEstado })
    fireEvent.click(screen.getByRole("button", { name: /Marcar reparado/ }))
    expect(onUpdateEstado).toHaveBeenCalledWith("REPARADO")
  })

  it("el resto de las transiciones está en 'Más estados…', sin repetir la principal", () => {
    const onUpdateEstado = vi.fn()
    renderCard({ estado: "EN_REPARACION" as EstadoOrden, onUpdateEstado })
    fireEvent.click(screen.getByRole("button", { name: /Más estados/ }))
    expect(screen.getByRole("button", { name: "Esperando repuesto" })).toBeInTheDocument()
    expect(screen.queryAllByRole("button", { name: /^Reparado$/ })).toHaveLength(0)
    fireEvent.click(screen.getByRole("button", { name: "Esperando repuesto" }))
    expect(onUpdateEstado).toHaveBeenCalledWith("ESPERANDO_REPUESTO")
  })

  it("respeta la acción principal que le pasa la ficha (null: todo en 'Cambiar estado…')", () => {
    renderCard({ estado: "REPARADO" as EstadoOrden, accionPrincipal: null })
    expect(screen.queryByRole("button", { name: /^Entregar/ })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Cambiar estado/ })).toBeInTheDocument()
  })

  it("en solo lectura muestra el estado sin botones de cambio", () => {
    renderCard({ estado: "EN_REPARACION" as EstadoOrden, soloLectura: true })
    expect(screen.getByText("En reparación")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Marcar reparado|Más estados|Cambiar estado/ })).not.toBeInTheDocument()
  })

  it("en un estado terminal no hay botones de cambio", () => {
    renderCard({ estado: "ENTREGADO" as EstadoOrden })
    expect(screen.queryByRole("button", { name: /Más estados|Cambiar estado/ })).not.toBeInTheDocument()
  })
})

describe("OrdenEstadoCard — cuánto hace", () => {
  const hace = (horas: number) => new Date(Date.now() - horas * 3_600_000).toISOString()

  it("cuenta desde que la orden entró en este estado, no desde el ingreso", () => {
    renderCard({ fechaIngreso: hace(47 * 24 + 1), estadoDesde: hace(3) })
    expect(screen.getByText("En este estado hace").parentElement).toHaveTextContent(/3h$/)
  })

  it("si no se sabe desde cuándo, dice cuánto hace que está en el taller", () => {
    renderCard({ fechaIngreso: hace(47 * 24 + 1), estadoDesde: null })
    expect(screen.queryByText("En este estado hace")).not.toBeInTheDocument()
    expect(screen.getByText("En el taller hace").parentElement).toHaveTextContent(/47d 1h$/)
  })
})

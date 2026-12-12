import { describe, it, expect } from "vitest"
import { etiquetaTurno, rubroAgendaPorVehiculo } from "../etiqueta"

describe("rubroAgendaPorVehiculo", () => {
  it("solo los rubros de vehículos", () => {
    expect(rubroAgendaPorVehiculo("automotor")).toBe(true)
    expect(rubroAgendaPorVehiculo("motos-bicicletas")).toBe(true)
    expect(rubroAgendaPorVehiculo("electronica")).toBe(false)
    expect(rubroAgendaPorVehiculo(null)).toBe(false)
  })
})

describe("etiquetaTurno", () => {
  const cliente = { nombre: "Juan Pérez" }

  it("fuera de los rubros de vehículos muestra el cliente", () => {
    expect(etiquetaTurno({ cliente, marca: "Ford", modelo: "Fiesta" }, false))
      .toEqual({ titulo: "Juan Pérez", subtitulo: null })
  })

  it("en automotor muestra vehículo y patente, con el cliente abajo", () => {
    expect(etiquetaTurno({ cliente, marca: "Ford", modelo: "Fiesta", numeroSerie: "AB123CD" }, true))
      .toEqual({ titulo: "Ford Fiesta · AB123CD", subtitulo: "Juan Pérez" })
  })

  it("sin patente muestra solo el vehículo", () => {
    expect(etiquetaTurno({ clienteSnapshot: { nombre: "Ana" }, marca: "Fiat", modelo: null }, true))
      .toEqual({ titulo: "Fiat", subtitulo: "Ana" })
  })

  it("sin datos del vehículo vuelve al cliente", () => {
    expect(etiquetaTurno({ cliente, marca: " ", modelo: null, numeroSerie: null }, true))
      .toEqual({ titulo: "Juan Pérez", subtitulo: null })
  })

  it("sin cliente ni vehículo", () => {
    expect(etiquetaTurno({}, true)).toEqual({ titulo: "Sin cliente", subtitulo: null })
  })
})

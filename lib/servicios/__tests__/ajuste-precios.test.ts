import { describe, it, expect } from "vitest"
import { precioAjustado, calcularAjuste } from "../ajuste-precios"

const local = { redondeo: 0, decimalesLocal: 2 }

describe("precioAjustado", () => {
  it("aplica un aumento porcentual", () => {
    expect(precioAjustado(1000, 10, null, local)).toBe(1100)
  })

  it("aplica una baja porcentual", () => {
    expect(precioAjustado(1000, -15, null, local)).toBe(850)
  })

  it("redondea a 2 decimales sin errores de coma flotante", () => {
    expect(precioAjustado(19.99, 7, null, local)).toBe(21.39)
  })

  it("redondea al múltiplo pedido en moneda local", () => {
    expect(precioAjustado(12345, 12, null, { redondeo: 100, decimalesLocal: 2 })).toBe(13800)
    expect(precioAjustado(12345, 12, null, { redondeo: 1000, decimalesLocal: 2 })).toBe(14000)
  })

  it("sin redondeo respeta los decimales de la moneda local", () => {
    expect(precioAjustado(1001, 10, null, { redondeo: 0, decimalesLocal: 0 })).toBe(1101)
    expect(precioAjustado(1005, 10, null, { redondeo: 0, decimalesLocal: 0 })).toBe(1106)
  })

  it("en divisa ignora el redondeo y deja 2 decimales", () => {
    expect(precioAjustado(45, 10, "USD", { redondeo: 100, decimalesLocal: 2 })).toBe(49.5)
  })

  it("nunca deja un precio negativo ni sube un precio cero", () => {
    expect(precioAjustado(0, 50, null, local)).toBe(0)
    expect(precioAjustado(5, -100, null, local)).toBe(0)
  })
})

describe("calcularAjuste", () => {
  const servicios = [
    { id: "a", precio: 1000, moneda: null },
    { id: "b", precio: 0, moneda: null },
    { id: "c", precio: 40, moneda: "USD" as const },
  ]

  it("devuelve solo las filas cuyo precio cambia", () => {
    expect(calcularAjuste(servicios, 10, local)).toEqual([
      { id: "a", antes: 1000, despues: 1100 },
      { id: "c", antes: 40, despues: 44 },
    ])
  })

  it("con 0% no cambia nada", () => {
    expect(calcularAjuste(servicios, 0, local)).toEqual([])
  })
})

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

  it("el redondeo nunca deja en cero un precio que era mayor a cero", () => {
    // 330 a múltiplos de 1.000 daba $0: queda sin redondear al múltiplo.
    expect(precioAjustado(300, 10, null, { redondeo: 1000, decimalesLocal: 2 })).toBe(330)
    expect(precioAjustado(300, -10, null, { redondeo: 1000, decimalesLocal: 2 })).toBe(270)
    expect(precioAjustado(4, -90, null, { redondeo: 10, decimalesLocal: 0 })).toBe(1)
    // Tampoco por los decimales de la moneda.
    expect(precioAjustado(1, -60, null, { redondeo: 0, decimalesLocal: 0 })).toBe(1)
    expect(precioAjustado(0.01, -90, "USD", { redondeo: 0, decimalesLocal: 2 })).toBe(0.01)
    // Con medio múltiplo o más, el redondeo sigue igual que siempre.
    expect(precioAjustado(500, 10, null, { redondeo: 1000, decimalesLocal: 2 })).toBe(1000)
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

describe("calcularAjuste con variantes", () => {
  const opciones = { redondeo: 0, decimalesLocal: 2 }

  it("ajusta las variantes con el mismo porcentaje que el precio base", () => {
    const [c] = calcularAjuste(
      [{ id: "a", precio: 100, moneda: null, variantes: [{ nombre: "iPhone 11", precio: 200 }, { nombre: "iPhone 12", precio: 300 }] }],
      10,
      opciones
    )
    expect(c.despues).toBe(110)
    expect(c.variantes).toEqual([{ nombre: "iPhone 11", precio: 220 }, { nombre: "iPhone 12", precio: 330 }])
    expect(c.variantesCambiadas).toBe(2)
  })

  it("incluye el servicio si solo cambian sus variantes", () => {
    const cambios = calcularAjuste(
      [{ id: "a", precio: 0, moneda: null, variantes: [{ nombre: "X", precio: 50 }] }],
      10,
      opciones
    )
    expect(cambios).toHaveLength(1)
    expect(cambios[0].variantes).toEqual([{ nombre: "X", precio: 55 }])
  })

  it("el redondeo tampoco deja en cero una variante barata", () => {
    const [c] = calcularAjuste(
      [{ id: "a", precio: 20000, moneda: null, variantes: [{ nombre: "Tornillo", precio: 300 }] }],
      10,
      { redondeo: 1000, decimalesLocal: 2 }
    )
    expect(c.despues).toBe(22000)
    expect(c.variantes).toEqual([{ nombre: "Tornillo", precio: 330 }])
  })

  it("sin variantes no agrega campos", () => {
    const [c] = calcularAjuste([{ id: "a", precio: 100, moneda: null }], 10, opciones)
    expect(c).toEqual({ id: "a", antes: 100, despues: 110 })
  })
})

import { describe, it, expect } from "vitest"
import { repartirEnColumnas } from "@/lib/turnos/columnas"

const h = (hora: number, min = 0) => hora * 60 + min
const reparto = (...tramos: Array<[number, number]>) =>
  repartirEnColumnas(tramos.map(([inicio, fin]) => ({ inicio, fin }))).map((r) => `${r.columna + 1}/${r.columnas}`)

describe("repartirEnColumnas", () => {
  it("sin turnos no hay nada que repartir", () => {
    expect(reparto()).toEqual([])
  })

  it("un turno solo usa todo el ancho", () => {
    expect(reparto([h(9), h(10)])).toEqual(["1/1"])
  })

  it("dos a la misma hora van lado a lado", () => {
    expect(reparto([h(9), h(10)], [h(9), h(10)])).toEqual(["1/2", "2/2"])
  })

  it("tres a la vez, tres columnas", () => {
    expect(reparto([h(9), h(10)], [h(9), h(10)], [h(9), h(10)])).toEqual(["1/3", "2/3", "3/3"])
  })

  it("encadenados: el tercero reusa la columna que se liberó y comparte el ancho del grupo", () => {
    expect(reparto([h(9), h(10)], [h(9, 30), h(11)], [h(10, 15), h(12)])).toEqual(["1/2", "2/2", "1/2"])
  })

  it("los cortos contenidos en uno largo van a su lado", () => {
    expect(reparto([h(9), h(13)], [h(10), h(11)], [h(11), h(12)])).toEqual(["1/2", "2/2", "2/2"])
  })

  it("los que se tocan sin pisarse no se achican", () => {
    expect(reparto([h(9), h(10)], [h(10), h(11)])).toEqual(["1/1", "1/1"])
  })

  it("un grupo no achica a los turnos del resto del día", () => {
    expect(reparto([h(9), h(10)], [h(9), h(10)], [h(15), h(16)])).toEqual(["1/2", "2/2", "1/1"])
  })

  it("responde en el orden en que llegaron, aunque no estén ordenados", () => {
    expect(reparto([h(15), h(16)], [h(9, 30), h(10)], [h(9), h(11)])).toEqual(["1/1", "2/2", "1/2"])
  })
})

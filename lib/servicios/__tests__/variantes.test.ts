import { describe, it, expect } from "vitest"
import {
  buscarVariante,
  combinarVariantes,
  parsearListaVariantes,
  coincideBusqueda,
  leerVariantes,
  nombreConVariante,
  varianteParaEquipo,
  variantesSchema,
} from "../variantes"

const v = (nombre: string, precio = 100) => ({ nombre, precio })

describe("variantesSchema", () => {
  it("acepta una lista vacía y recorta los nombres", () => {
    expect(variantesSchema.parse([])).toEqual([])
    expect(variantesSchema.parse([v("  iPhone 12 ")])).toEqual([v("iPhone 12")])
  })

  it("rechaza nombres repetidos sin importar tildes ni mayúsculas", () => {
    const r = variantesSchema.safeParse([v("Módulo A"), v("modulo a")])
    expect(r.success).toBe(false)
  })

  it("rechaza nombre vacío y precio negativo", () => {
    expect(variantesSchema.safeParse([v("  ")]).success).toBe(false)
    expect(variantesSchema.safeParse([v("X", -1)]).success).toBe(false)
  })
})

describe("leerVariantes", () => {
  it("devuelve [] ante valores que no son lista y descarta entradas rotas", () => {
    expect(leerVariantes(null)).toEqual([])
    expect(leerVariantes({})).toEqual([])
    expect(leerVariantes([v("Ok", 10), { nombre: "", precio: 1 }, { nombre: "Sin precio" }, "x"])).toEqual([v("Ok", 10)])
  })

  it("convierte precios guardados como texto", () => {
    expect(leerVariantes([{ nombre: "A", precio: "15.5" }])).toEqual([v("A", 15.5)])
  })
})

describe("buscarVariante", () => {
  it("encuentra sin distinguir tildes, mayúsculas ni espacios", () => {
    const lista = [v("iPhone 12"), v("Módulo Samsung")]
    expect(buscarVariante(lista, " iphone  12 ")).toEqual(v("iPhone 12"))
    expect(buscarVariante(lista, "modulo samsung")).toEqual(v("Módulo Samsung"))
    expect(buscarVariante(lista, "iPhone 13")).toBeNull()
  })
})

describe("nombreConVariante", () => {
  it("agrega la variante al nombre solo si hay", () => {
    expect(nombreConVariante("Cambio de pantalla", "iPhone 12")).toBe("Cambio de pantalla – iPhone 12")
    expect(nombreConVariante("Cambio de pantalla", null)).toBe("Cambio de pantalla")
  })
})

describe("varianteParaEquipo", () => {
  const lista = [v("iPhone 12"), v("iPhone 12 Pro"), v("iPhone 11"), v("Samsung A54"), v("Moto G 128")]

  it("elige la variante cuyas palabras están todas en el equipo", () => {
    expect(varianteParaEquipo(lista, "Apple iPhone 11")?.nombre).toBe("iPhone 11")
    expect(varianteParaEquipo(lista, "Samsung Galaxy A54 5G")?.nombre).toBe("Samsung A54")
  })

  it("prefiere la más específica", () => {
    expect(varianteParaEquipo(lista, "iPhone 12 Pro Max")?.nombre).toBe("iPhone 12 Pro")
    expect(varianteParaEquipo(lista, "iphone 12")?.nombre).toBe("iPhone 12")
  })

  it("compara palabras enteras", () => {
    expect(varianteParaEquipo([v("Moto G 12")], "Moto G 128")).toBeNull()
  })

  it("no adivina si dos empatan, ni sin equipo", () => {
    expect(varianteParaEquipo([v("iPhone 12"), v("12 Pro")], "iPhone 12 Pro")).toBeNull()
    expect(varianteParaEquipo(lista, "")).toBeNull()
    expect(varianteParaEquipo(lista, null)).toBeNull()
    expect(varianteParaEquipo(lista, "Notebook Lenovo")).toBeNull()
  })
})

describe("coincideBusqueda", () => {
  it("exige todas las palabras, como prefijo y sin tildes", () => {
    expect(coincideBusqueda("Cambio de pantalla – iPhone 12", "pant ipho 12")).toBe(true)
    expect(coincideBusqueda("Cambio de pantalla – iPhone 12", "pantalla 13")).toBe(false)
    expect(coincideBusqueda("Instalación de Windows", "instalacion")).toBe(true)
    expect(coincideBusqueda("Lo que sea", "  ")).toBe(true)
  })
})

describe("parsearListaVariantes", () => {
  it("lee tabulado, punto y coma y precio al final", () => {
    const r = parsearListaVariantes("iPhone 11\t65000\niPhone 12; 85.000\n\nSamsung A54 $ 70.500,50\nMoto G 128 - 40000")
    expect(r.lineasConError).toEqual([])
    expect(r.variantes).toEqual([
      v("iPhone 11", 65000),
      v("iPhone 12", 85000),
      v("Samsung A54", 70500.5),
      v("Moto G 128", 40000),
    ])
  })

  it("informa las líneas que no puede leer", () => {
    const r = parsearListaVariantes("Sin precio\niPhone 12; abc\n; 100\nOk 10")
    expect(r.lineasConError).toEqual([1, 2, 3])
    expect(r.variantes).toEqual([v("Ok", 10)])
  })
})

describe("combinarVariantes", () => {
  it("actualiza las que ya existen y agrega las nuevas", () => {
    expect(combinarVariantes([v("iPhone 11", 1), v("iPhone 12", 2)], [v("iphone 12", 5), v("iPhone 13", 6)])).toEqual([
      v("iPhone 11", 1),
      v("iPhone 12", 5),
      v("iPhone 13", 6),
    ])
  })
})

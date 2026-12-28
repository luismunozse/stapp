import { describe, it, expect } from "vitest"
import {
  presupuestoConServicios,
  resolverServicioAlta,
  sanearServiciosBorrador,
  servicioAltaDesdeCatalogo,
  serviciosAltaParaEnviar,
  totalServiciosAlta,
  type ServicioAlta,
} from "@/lib/servicios/servicios-alta"

const mantenimiento = { id: "srv-1", nombre: "Mantenimiento mensual", precio: 25000, moneda: null, variantes: [] }
const pantalla = {
  id: "srv-2",
  nombre: "Cambio de pantalla",
  precio: 50000,
  moneda: null,
  variantes: [{ nombre: "iPhone 11", precio: 60000 }, { nombre: "iPhone 12", precio: 85000 }],
}
const enPesos = (monto: number) => monto
const linea = (extra: Partial<ServicioAlta> = {}): ServicioAlta => ({ ...servicioAltaDesdeCatalogo(mantenimiento), ...extra })

describe("resolverServicioAlta", () => {
  it("usa el precio de la lista", () => {
    expect(resolverServicioAlta(linea(), "Apple iPhone 12", 0)).toMatchObject({ nombre: "Mantenimiento mensual", variante: null, precio: 25000 })
  })

  it("elige solo el modelo que coincide con el equipo, y lo sigue si el equipo cambia", () => {
    const l = servicioAltaDesdeCatalogo(pantalla)
    expect(resolverServicioAlta(l, "Apple iPhone 12", 0)).toMatchObject({
      nombre: "Cambio de pantalla – iPhone 12", variante: "iPhone 12", autoelegida: true, precio: 85000,
    })
    expect(resolverServicioAlta(l, "Apple iPhone 11", 0)).toMatchObject({ variante: "iPhone 11", precio: 60000 })
    expect(resolverServicioAlta(l, "Moto G", 0)).toMatchObject({ variante: null, autoelegida: false, precio: 50000 })
  })

  it("el modelo elegido a mano no se cambia por el equipo", () => {
    const l = { ...servicioAltaDesdeCatalogo(pantalla), variante: { nombre: "iPhone 11" } }
    expect(resolverServicioAlta(l, "Apple iPhone 12", 0)).toMatchObject({ variante: "iPhone 11", autoelegida: false, precio: 60000 })
  })

  it("aplica el descuento del cliente mayorista sobre la lista, no sobre un precio escrito a mano", () => {
    expect(resolverServicioAlta(linea(), "", 10)).toMatchObject({ precioLista: 25000, precio: 22500 })
    expect(resolverServicioAlta(linea({ precioManual: 20000 }), "", 10).precio).toBe(20000)
  })
})

describe("totalServiciosAlta", () => {
  it("suma precio por cantidad", () => {
    expect(totalServiciosAlta([linea({ cantidad: 2 }), servicioAltaDesdeCatalogo(pantalla)], "iPhone 12", 0, enPesos)).toBe(135000)
  })

  it("convierte las líneas en divisa", () => {
    const enUsd = servicioAltaDesdeCatalogo({ ...mantenimiento, precio: 10, moneda: "USD" })
    expect(totalServiciosAlta([enUsd, linea()], "", 0, (m, moneda) => (moneda ? m * 1500 : m))).toBe(40000)
  })

  it("sin cotización para una línea en divisa no hay total", () => {
    const enUsd = servicioAltaDesdeCatalogo({ ...mantenimiento, precio: 10, moneda: "USD" })
    expect(totalServiciosAlta([enUsd, linea()], "", 0, (m, moneda) => (moneda ? null : m))).toBeNull()
  })
})

describe("presupuestoConServicios", () => {
  it("vacío o en cero, pasa a ser la suma", () => {
    expect(presupuestoConServicios(undefined, 0, 25000)).toBe(25000)
    expect(presupuestoConServicios(0, 0, 25000)).toBe(25000)
    expect(presupuestoConServicios(NaN, 0, 25000)).toBe(25000)
  })

  it("si venía de los servicios, sigue a la suma", () => {
    expect(presupuestoConServicios(25000, 25000, 40000)).toBe(40000)
    expect(presupuestoConServicios(25000, 25000, 0)).toBeUndefined()
  })

  it("escrito a mano, no se toca", () => {
    expect(presupuestoConServicios(30000, 0, 25000)).toBe(30000)
    expect(presupuestoConServicios(30000, 25000, 0)).toBe(30000)
  })
})

describe("serviciosAltaParaEnviar", () => {
  it("manda el precio en pantalla, el modelo elegido y la cantidad", () => {
    expect(serviciosAltaParaEnviar([servicioAltaDesdeCatalogo(pantalla), linea({ cantidad: 3 })], "iPhone 12", 10)).toEqual([
      { servicioId: "srv-2", cantidad: 1, variante: "iPhone 12", precioUnitario: 76500 },
      { servicioId: "srv-1", cantidad: 3, precioUnitario: 22500 },
    ])
  })

  it("en divisa manda el precio en esa divisa", () => {
    const enUsd = servicioAltaDesdeCatalogo({ ...mantenimiento, precio: 10, moneda: "USD" })
    expect(serviciosAltaParaEnviar([enUsd], "", 0)).toEqual([{ servicioId: "srv-1", cantidad: 1, precioOrigen: 10 }])
  })
})

describe("sanearServiciosBorrador", () => {
  it("devuelve lo mismo que se guardó", () => {
    const guardado = [servicioAltaDesdeCatalogo(pantalla), linea({ cantidad: 2, precioManual: 100 })]
    expect(sanearServiciosBorrador(JSON.parse(JSON.stringify(guardado)))).toEqual(guardado)
  })

  it("un borrador viejo o con otra forma queda sin servicios", () => {
    expect(sanearServiciosBorrador(undefined)).toEqual([])
    expect(sanearServiciosBorrador("x")).toEqual([])
    expect(sanearServiciosBorrador([{ servicioId: 1 }])).toEqual([])
  })
})

import { describe, it, expect } from "vitest"
import { categoriasDe, filtrarServicios, SIN_CATEGORIA, claveCategoria } from "../filtrar-servicios"

const srv = (codigo: string, nombre: string, categoria: string | null, activo = true, descripcion: string | null = null) => ({
  codigo, nombre, categoria, activo, descripcion,
})

const catalogo = [
  srv("SRV-001", "Instalación de Windows", "Software"),
  srv("SRV-002", "Limpieza interna", "Mantenimiento"),
  srv("SRV-003", "Backup de datos", "software "),
  srv("SRV-004", "Cambio de pantalla", null, false, "Incluye mano de obra"),
  srv("SRV-005", "Antivirus", "Sóftware"),
]

const sinFiltros = { busqueda: "", categoria: "", estado: "todos" as const }

describe("categoriasDe", () => {
  it("agrupa mayúsculas, tildes y espacios, y usa la escritura más común", () => {
    expect(categoriasDe(catalogo)).toEqual([
      { clave: "mantenimiento", etiqueta: "Mantenimiento", cantidad: 1 },
      { clave: "software", etiqueta: "software", cantidad: 3 },
      { clave: SIN_CATEGORIA, etiqueta: "Sin categoría", cantidad: 1 },
    ])
  })

  it("trata la categoría en blanco como sin categoría", () => {
    expect(claveCategoria("   ")).toBe(SIN_CATEGORIA)
  })
})

describe("filtrarServicios", () => {
  const codigos = (lista: { codigo: string }[]) => lista.map((s) => s.codigo)

  it("busca por nombre sin importar tildes", () => {
    expect(codigos(filtrarServicios(catalogo, { ...sinFiltros, busqueda: "instalacion" }))).toEqual(["SRV-001"])
  })

  it("busca por código, categoría y descripción", () => {
    expect(codigos(filtrarServicios(catalogo, { ...sinFiltros, busqueda: "srv-002" }))).toEqual(["SRV-002"])
    expect(codigos(filtrarServicios(catalogo, { ...sinFiltros, busqueda: "mantenim" }))).toEqual(["SRV-002"])
    expect(codigos(filtrarServicios(catalogo, { ...sinFiltros, busqueda: "mano de obra" }))).toEqual(["SRV-004"])
  })

  it("filtra por categoría, incluida la de sin categoría", () => {
    expect(codigos(filtrarServicios(catalogo, { ...sinFiltros, categoria: "software" }))).toEqual(["SRV-001", "SRV-003", "SRV-005"])
    expect(codigos(filtrarServicios(catalogo, { ...sinFiltros, categoria: SIN_CATEGORIA }))).toEqual(["SRV-004"])
  })

  it("filtra por estado", () => {
    expect(codigos(filtrarServicios(catalogo, { ...sinFiltros, estado: "inactivos" }))).toEqual(["SRV-004"])
    expect(filtrarServicios(catalogo, { ...sinFiltros, estado: "activos" })).toHaveLength(4)
  })

  it("combina filtros", () => {
    expect(codigos(filtrarServicios(catalogo, { busqueda: "back", categoria: "software", estado: "activos" }))).toEqual(["SRV-003"])
  })
})

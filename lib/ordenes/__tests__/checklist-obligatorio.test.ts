import { describe, it, expect } from "vitest"
import { esCelularTabletOComputadora, esPcDeEscritorio, preguntaFrena } from "../checklist-obligatorio"

describe("esPcDeEscritorio", () => {
  it("Computadora con Tipo de PC = Desktop", () => {
    expect(esPcDeEscritorio({ tipoNombre: "Computadora", tipoPc: "Desktop" })).toBe(true)
  })

  it("tipo de equipo propio llamado PC de escritorio", () => {
    expect(esPcDeEscritorio({ tipoNombre: "PC de Escritorio" })).toBe(true)
  })

  it("notebook y all-in-one siguen con el checklist obligatorio", () => {
    expect(esPcDeEscritorio({ tipoNombre: "Computadora", tipoPc: "Notebook" })).toBe(false)
    expect(esPcDeEscritorio({ tipoNombre: "Computadora", tipoPc: "All-in-One" })).toBe(false)
  })

  it("sin Tipo de PC elegido o con otro tipo de equipo", () => {
    expect(esPcDeEscritorio({ tipoNombre: "Computadora" })).toBe(false)
    expect(esPcDeEscritorio({ tipoNombre: "Celular", tipoPc: undefined })).toBe(false)
    expect(esPcDeEscritorio({})).toBe(false)
  })
})

describe("esCelularTabletOComputadora", () => {
  it.each([
    ["Celular", "CELULAR"],
    ["Celulares", "CELULARES"],
    ["Teléfono", "TELEFONO"],
    ["iPhone", "IPHONE"],
    ["Tablet", "4"],
    ["iPad", "IPAD"],
    ["Computadora", "COMPUTADORA"],
    ["Notebook/laptop", "NOTEBOOK"],
    ["Netbooks ", "NETBOOK"],
    ["Pc", "2"],
    ["MacBook", "MACBOOK"],
    ["All in one  (todo en uno)", "8"],
  ])("%s", (nombre, codigo) => {
    expect(esCelularTabletOComputadora({ nombre, codigo })).toBe(true)
  })

  it.each([
    ["Televisor ", "TV"],
    ["Pulidora de piso", "PULIDORA"],
    ["Atornillador ", "TALADRO"],
    ["Microondas ", "MICRO"],
    ["Maquina de cortar el pasto ", "MAQ1"],
    ["Amplificador/potencia ", "AMPL"],
    ["Impresora", "IMPRESORA"],
    ["Consola", "CONSOLA"],
    ["Parlante portátil", "PARLANTE"],
    ["Pistola", "PCP"],
  ])("%s no", (nombre, codigo) => {
    expect(esCelularTabletOComputadora({ nombre, codigo })).toBe(false)
  })
})

describe("preguntaFrena", () => {
  const pantalla = { label: "Pantalla en buen estado", requerido: true }
  const propia = { label: "Cable power", requerido: true }
  const televisor = { nombre: "Televisor", codigo: "TV" }
  const celular = { nombre: "Celular", codigo: "CELULAR" }

  it("las preguntas de fábrica de la plantilla general no frenan una máquina", () => {
    expect(preguntaFrena(pantalla, { rubro: "electronica", alcance: "general", tipo: televisor })).toBe(false)
  })

  it("en un celular siguen frenando", () => {
    expect(preguntaFrena(pantalla, { rubro: "electronica", alcance: "general", tipo: celular })).toBe(true)
  })

  it("lo que el taller agregó a la plantilla general frena en cualquier tipo", () => {
    expect(preguntaFrena(propia, { rubro: "electronica", alcance: "general", tipo: televisor })).toBe(true)
  })

  it("la plantilla propia del tipo frena siempre", () => {
    expect(preguntaFrena(pantalla, { rubro: "electronica", alcance: "propia", tipo: televisor })).toBe(true)
  })

  it("una plantilla prestada de otro tipo no frena una máquina, pero sí un celular", () => {
    expect(preguntaFrena(propia, { rubro: "electronica", alcance: "prestada", tipo: televisor })).toBe(false)
    expect(preguntaFrena(propia, { rubro: "electronica", alcance: "prestada", tipo: celular })).toBe(true)
  })

  it("fuera de electrónica no cambia nada", () => {
    const auto = { nombre: "Auto", codigo: "AUTO" }
    const km = { label: "Kilometraje de ingreso", requerido: true }
    expect(preguntaFrena(km, { rubro: "automotor", alcance: "general", tipo: auto })).toBe(true)
    expect(preguntaFrena(km, { rubro: "generico", alcance: "prestada", tipo: auto })).toBe(true)
    expect(preguntaFrena(km, { rubro: null, alcance: "general", tipo: auto })).toBe(true)
  })

  it("lo opcional nunca frena y sin tipo elegido queda como está", () => {
    expect(preguntaFrena({ ...pantalla, requerido: false }, { rubro: "electronica", alcance: "propia", tipo: celular })).toBe(false)
    expect(preguntaFrena(pantalla, { rubro: "electronica", alcance: "general", tipo: null })).toBe(true)
  })
})

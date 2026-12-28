// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SWRConfig } from "swr"
import type { Mantenimiento } from "@/lib/mantenimientos/mantenimiento"

let rol = "ADMIN"
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: rol } } }) }))
let palabra: Record<string, string> = {}
vi.mock("@/contexts/currency-context", async (original) => {
  const real = await original<typeof import("@/contexts/currency-context")>()
  return { ...real, useTerminologia: () => { const t = real.useTerminologia(); return (k: string) => palabra[k] ?? t(k) } }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { ClienteMantenimientos } from "@/components/clientes/detalle/cliente-mantenimientos"

const MANT: Mantenimiento = {
  id: "m1", sucursalId: "suc-1", servicioId: "s1", servicio: "Mantenimiento mensual", variante: null, tipoDispositivo: "COMPUTADORA",
  descripcion: "PCs de la oficina", precio: 40000, moneda: null, precioFijo: null, tecnicoId: null, tecnico: null,
  diaDelMes: 5, cadaMeses: 1, proximaFecha: "2027-01-05", activo: true, sinCupo: false,
}
const SERVICIOS = [
  { id: "s1", nombre: "Mantenimiento mensual", precio: "40000", moneda: null, variantes: [] },
  { id: "s2", nombre: "Mantenimiento sin precio", precio: "0", moneda: null, variantes: [] },
  { id: "s3", nombre: "Limpieza", precio: "30", moneda: "USD", variantes: [{ nombre: "Notebook", precio: 45 }] },
]

let extras: { id: string; nombre: string; precio: string; moneda: null; variantes: never[]; activo?: boolean }[]
let lista: Mantenimiento[]
let falla: Record<string, boolean>
let pedidos: { url: string; method: string; body: any }[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"))
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  rol = "ADMIN"
  palabra = {}
  extras = []
  lista = [MANT]
  falla = {}
  pedidos = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const ruta = url.split("?")[0]
    if (method !== "GET") {
      pedidos.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      return falla.guardar ? Response.json({ error: "La fecha tiene que ser de hoy en adelante" }, { status: 400 }) : Response.json(MANT)
    }
    if (falla[ruta]) return Response.json({ error: "caída" }, { status: 500 })
    if (ruta === "/api/mantenimientos") return Response.json({ data: lista })
    if (ruta === "/api/servicios") {
      const inactivos = url.includes("incluirInactivos=true")
      return Response.json({ servicios: [...SERVICIOS, ...extras].filter((s) => inactivos || (s as { activo?: boolean }).activo !== false) })
    }
    if (ruta === "/api/tipos-dispositivo") return Response.json([{ id: "1", codigo: "COMPUTADORA", nombre: "Computadora" }, { id: "2", codigo: "OTRO", nombre: "Otro" }])
    if (ruta === "/api/tecnicos") return Response.json([{ id: "t1", nombre: "Tito", activo: true }])
    return Response.json({}, { status: 404 })
  }))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const mostrar = (descuentoPct = 0) =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
      <ClienteMantenimientos clienteId="c1" descuentoPct={descuentoPct} />
    </SWRConfig>
  )

async function elegirOpcion(campo: string, opcion: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: campo }), { key: "ArrowDown" })
  fireEvent.click(await screen.findByRole("option", { name: opcion }))
}
const escribir = (campo: string | RegExp, valor: string) => fireEvent.change(screen.getByLabelText(campo), { target: { value: valor } })

async function abrirAlta() {
  fireEvent.click(await screen.findByRole("button", { name: "Programar" }))
  await screen.findByRole("list", { name: "Servicios de tu lista" })
}
const elegirServicio = (nombre: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${nombre}`) }))

describe("mantenimientos en la ficha del cliente", () => {
  it.each(["VENDEDOR", "TECNICO"])("%s no los ve ni los pide", (r) => {
    rol = r
    const { container } = mostrar()
    expect(container).toBeEmptyDOMElement()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("muestra qué, cuánto, cada cuánto y cuándo", async () => {
    mostrar()
    const fila = (await screen.findByText("Mantenimiento mensual")).closest("li")!
    expect(fila).toHaveTextContent("PCs de la oficina")
    expect(fila).toHaveTextContent(/40\.000/)
    expect(fila).toHaveTextContent("Día 5 de cada mes")
    expect(fila).toHaveTextContent("Próxima orden: 05/01/2027")
  })

  it("sin ninguno explica para qué sirve", async () => {
    lista = []
    mostrar()
    expect(await screen.findByText(/la orden se crea sola/i)).toBeInTheDocument()
  })

  it("si no cargan ofrece reintentar y no dice que no hay", async () => {
    falla["/api/mantenimientos"] = true
    mostrar()
    const reintentar = await screen.findByRole("button", { name: "Reintentar" })
    expect(screen.queryByText(/la orden se crea sola/i)).not.toBeInTheDocument()
    falla = {}
    fireEvent.click(reintentar)
    expect(await screen.findByText("Mantenimiento mensual")).toBeInTheDocument()
  })

  it("distingue en pausa, sin cupo y servicio eliminado", async () => {
    lista = [
      { ...MANT, id: "a", descripcion: "Uno", activo: false },
      { ...MANT, id: "b", descripcion: "Dos", sinCupo: true },
      { ...MANT, id: "c", descripcion: "Tres", servicio: null, precio: null },
    ]
    mostrar()
    const fila = async (t: string) => (await screen.findByText(t)).closest("li")!
    expect(await fila("Uno")).toHaveTextContent("En pausa")
    expect(await fila("Uno")).not.toHaveTextContent("Próxima orden")
    expect(await fila("Dos")).toHaveTextContent("Llegaste al límite de órdenes de tu plan")
    expect(await fila("Tres")).toHaveTextContent("El servicio ya no está en tu lista")
  })

  it("programa uno nuevo", async () => {
    lista = []
    mostrar()
    await abrirAlta()
    elegirServicio("Mantenimiento mensual")
    await elegirOpcion("Tipo de equipo", "Computadora")
    escribir("Descripción", "PCs de la oficina")
    escribir("Primera orden", "2027-01-31")
    await elegirOpcion("Se repite", "Cada 3 meses")
    expect(screen.getByText(/Día 31, cada 3 meses/)).toHaveTextContent("Si el mes no llega al 31, se crea el último día")
    await elegirOpcion("Técnico", "Tito")
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(pedidos).toHaveLength(1))
    expect(pedidos[0]).toEqual({
      url: "/api/mantenimientos", method: "POST",
      body: {
        clienteId: "c1", servicioId: "s1", variante: null, tipoDispositivo: "COMPUTADORA", descripcion: "PCs de la oficina",
        precioFijo: null, tecnicoId: "t1", proximaFecha: "2027-01-31", cadaMeses: 3,
      },
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("manda el modelo y el precio fijo", async () => {
    mostrar()
    await abrirAlta()
    elegirServicio("Limpieza")
    fireEvent.click(screen.getByRole("button", { name: /^Notebook/ }))
    await elegirOpcion("Tipo de equipo", "Otro")
    escribir("Descripción", "Notebook de Ana")
    escribir("Primera orden", "2027-01-10")
    await elegirOpcion("Precio", "Uno fijo para este cliente")
    escribir("Precio fijo (USD)", "38,5")
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(pedidos).toHaveLength(1))
    expect(pedidos[0].body).toMatchObject({ servicioId: "s3", variante: "Notebook", precioFijo: 38.5, cadaMeses: 1, tecnicoId: null })
  })

  it("con precio fijo elegido y vacío no guarda como si fuera el de la lista", async () => {
    mostrar()
    await abrirAlta()
    elegirServicio("Mantenimiento mensual")
    await elegirOpcion("Tipo de equipo", "Otro")
    escribir("Descripción", "PCs")
    escribir("Primera orden", "2027-01-10")
    await elegirOpcion("Precio", "Uno fijo para este cliente")
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Escribí el precio fijo")
    expect(pedidos).toHaveLength(0)
  })

  it("aclara que un servicio en $0 deja la orden sin precio", async () => {
    mostrar()
    await abrirAlta()
    elegirServicio("Mantenimiento sin precio")
    expect(screen.getByText(/está en \$0 en tu lista/)).toBeInTheDocument()
    await elegirOpcion("Precio", "Uno fijo para este cliente")
    expect(screen.queryByText(/está en \$0 en tu lista/)).not.toBeInTheDocument()
  })

  it("al cliente mayorista le muestra el precio con su descuento", async () => {
    mostrar(10)
    await abrirAlta()
    elegirServicio("Mantenimiento mensual")
    expect(screen.getByText(/Con el 10% de este cliente mayorista/)).toBeInTheDocument()
    expect(screen.getByText(/Hoy sería/)).toHaveTextContent(/36\.000/)
  })

  it("editar arranca con lo guardado y no manda una fecha que nadie tocó", async () => {
    lista = [{ ...MANT, diaDelMes: 31, proximaFecha: "2027-02-28", precioFijo: 35000, precio: 35000 }]
    mostrar()
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }))
    expect(await screen.findByLabelText("Próxima orden")).toHaveValue("2027-02-28")
    expect(screen.getByText(/Día 31 de cada mes/, { selector: "form *" })).toBeInTheDocument()
    await screen.findByRole("button", { name: "Cambiar servicio" })
    escribir("Descripción", "PCs y servidor")
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(pedidos).toHaveLength(1))
    expect(pedidos[0]).toMatchObject({
      url: "/api/mantenimientos/m1", method: "PUT",
      body: { servicioId: "s1", descripcion: "PCs y servidor", precioFijo: 35000, tipoDispositivo: "COMPUTADORA" },
    })
    expect(pedidos[0].body).not.toHaveProperty("proximaFecha")
  })

  it("si se cambia la fecha, la manda", async () => {
    mostrar()
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }))
    await screen.findByRole("button", { name: "Cambiar servicio" })
    escribir("Próxima orden", "2027-01-20")
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(pedidos).toHaveLength(1))
    expect(pedidos[0].body).toMatchObject({ proximaFecha: "2027-01-20" })
  })

  it("Enter en el buscador de servicios o de modelos no guarda", async () => {
    extras = Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, nombre: `Otro ${i}`, precio: "1", moneda: null, variantes: [] }))
    mostrar()
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }))
    fireEvent.click(await screen.findByRole("button", { name: "Cambiar servicio" }))
    // fireEvent devuelve false cuando se evitó la acción del navegador, que acá es enviar el formulario.
    expect(fireEvent.keyDown(screen.getByLabelText("Buscar servicio"), { key: "Enter" })).toBe(false)
    elegirServicio("Limpieza")
    expect(fireEvent.keyDown(screen.getByLabelText("Buscar variante"), { key: "Enter" })).toBe(false)
  })

  it("deja conservar un servicio desactivado, sin ofrecer los otros desactivados", async () => {
    extras = [
      { id: "s8", nombre: "Mensual viejo", precio: "100", moneda: null, variantes: [], activo: false },
      { id: "s9", nombre: "Otro viejo", precio: "100", moneda: null, variantes: [], activo: false },
    ]
    lista = [{ ...MANT, servicioId: "s8", servicio: "Mensual viejo" }]
    mostrar()
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }))
    fireEvent.click(await screen.findByRole("button", { name: "Cambiar servicio" }))
    expect(screen.queryByRole("button", { name: /^Otro viejo/ })).not.toBeInTheDocument()
    elegirServicio("Mensual viejo")
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(pedidos).toHaveLength(1))
    expect(pedidos[0].body).toMatchObject({ servicioId: "s8" })
  })

  it.each([
    ["a las 6 no promete que sale en una hora", "2026-12-28T09:00:00Z", false],
    ["a las 12 avisa que sale en la próxima hora", "2026-12-28T15:00:00Z", true],
  ])("si la fecha es hoy, %s", async (_caso, ahora, promete) => {
    vi.setSystemTime(new Date(ahora))
    mostrar()
    await abrirAlta()
    escribir("Primera orden", "2026-12-28")
    expect(!!screen.queryByText(/en la próxima hora/)).toBe(promete)
  })

  it("usa la palabra del rubro", async () => {
    palabra = { equipo: "Vehículo", equipoPlural: "Vehículos" }
    mostrar()
    await abrirAlta()
    expect(screen.getByRole("combobox", { name: "Tipo de vehículo" })).toBeInTheDocument()
    expect(screen.getByText(/Sale como vehículo en la orden/)).toHaveTextContent("Vehículos de la empresa")
  })

  it("si el servidor lo rechaza, dice por qué y no cierra", async () => {
    falla.guardar = true
    mostrar()
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }))
    await screen.findByRole("button", { name: "Cambiar servicio" })
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("La fecha tiene que ser de hoy en adelante")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("si no cargan los servicios ofrece reintentar", async () => {
    falla["/api/servicios"] = true
    mostrar()
    fireEvent.click(await screen.findByRole("button", { name: "Programar" }))
    expect(await screen.findByText(/No pudimos cargar los servicios/)).toBeInTheDocument()
    falla = {}
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByRole("list", { name: "Servicios de tu lista" })).toBeInTheDocument()
  })

  it.each([
    ["Pausar", true, false],
    ["Reanudar", false, true],
  ])("%s", async (boton, activo, manda) => {
    lista = [{ ...MANT, activo }]
    mostrar()
    fireEvent.click(await screen.findByRole("button", { name: boton }))
    await waitFor(() => expect(pedidos).toEqual([{ url: "/api/mantenimientos/m1", method: "PATCH", body: { activo: manda } }]))
  })

  it("eliminar pide confirmación y aclara que las órdenes quedan", async () => {
    mostrar()
    fireEvent.click(await screen.findByRole("button", { name: "Eliminar mantenimiento de PCs de la oficina" }))
    const dialogo = await screen.findByRole("dialog")
    expect(dialogo).toHaveTextContent("Las órdenes que ya se crearon quedan")
    expect(pedidos).toHaveLength(0)
    fireEvent.click(within(dialogo).getByRole("button", { name: "Eliminar" }))
    await waitFor(() => expect(pedidos).toMatchObject([{ url: "/api/mantenimientos/m1", method: "DELETE" }]))
  })
})

// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from "vitest"
import { agregarDatosDelTaller } from "@/lib/account-deletion/export-datos"
import { baseSimulada } from "./base-simulada"

const ORG = "o1"
const CLIENTES = [{ id: "k1", nombre: "Ana Pérez" }]

const orden = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `ord${n}`,
  organization_id: ORG,
  codigo_orden: String(n).padStart(5, "0"),
  cliente_id: "k1",
  tecnico_id: "u1",
  problema_reportado: "No enciende",
  ...extra,
})

async function exportar(tablas: Record<string, Array<Record<string, unknown>>>, errores?: Record<string, string>) {
  const { pedidos } = baseSimulada(
    { users: [{ id: "u1", nombre: "Beto", password: "hash", organization_id: ORG }], ...tablas },
    errores
  )
  const archivos: Record<string, string> = {}
  const nombres = await agregarDatosDelTaller(
    { addText: (n, t) => void (archivos[n] = t), addBytes: () => {} },
    ORG,
    CLIENTES
  )
  return { archivos, nombres, pedidos }
}

const lineas = (csv: string) => csv.replace(/^\uFEFF/, "").trim().split("\r\n")

describe("agregarDatosDelTaller", () => {
  beforeEach(() => vi.clearAllMocks())

  it("con 1.001 órdenes no pierde repuestos ni servicios, y los pide de a 200", async () => {
    const ordenes = Array.from({ length: 1001 }, (_, i) => orden(i + 1))
    const { archivos, pedidos } = await exportar({
      ordenes_servicio: ordenes,
      repuestos_orden: ordenes.map((o) => ({ id: `r-${o.id}`, orden_id: o.id, nombre: "Pantalla" })),
      servicios_orden: ordenes.map((o) => ({ id: `s-${o.id}`, orden_id: o.id, nombre: "Cambio" })),
    })
    expect(lineas(archivos["ordenes.csv"])).toHaveLength(1002)
    expect(lineas(archivos["ordenes_repuestos.csv"])).toHaveLength(1002)
    expect(lineas(archivos["ordenes_servicios.csv"])).toHaveLength(1002)
    const tandas = pedidos.filter((p) => p.tabla === "repuestos_orden").map((p) => p.in!.ids.length)
    expect(Math.max(...tandas)).toBe(200)
  })

  it("ordenes.csv trae cliente y técnico por nombre", async () => {
    const { archivos } = await exportar({ ordenes_servicio: [orden(7)] })
    const [cabecera, fila] = lineas(archivos["ordenes.csv"])
    expect(cabecera.split(",").slice(0, 2)).toEqual(["cliente", "tecnico"])
    expect(fila.startsWith("Ana Pérez,Beto,")).toBe(true)
    expect(fila).toContain("No enciende")
  })

  it("no exporta la clave del equipo, los tokens públicos, las firmas ni las contraseñas", async () => {
    const { archivos, pedidos } = await exportar({
      ordenes_servicio: [
        orden(1, { password_dispositivo: "SECRETO-1", public_token: "SECRETO-2", firma_cliente_entrega: "SECRETO-3", firma_cliente_recepcion: "SECRETO-4" }),
      ],
      cotizaciones: [{ id: "q1", organization_id: ORG, numero_cotizacion: "P-1", public_token: "SECRETO-5", firma_aprobacion: "SECRETO-6" }],
      checklist_recepcion: [{ id: "c1", orden_id: "ord1", valores: { enciende: true }, firma_cliente: "SECRETO-7" }],
      recepciones: [{ id: "x1", organization_id: ORG, codigo: "R-1", firma_cliente: "SECRETO-8" }],
    })
    const todo = Object.values(archivos).join("\n")
    expect(todo).not.toContain("SECRETO")
    expect(todo).not.toContain("hash")
    expect(pedidos.find((p) => p.tabla === "users")!.select).toBe("id, nombre")
  })

  it("el historial dice de qué orden es y quién lo hizo", async () => {
    const { archivos } = await exportar({
      ordenes_servicio: [orden(7)],
      orden_eventos: [
        { id: "e1", organization_id: ORG, orden_id: "ord7", tipo: "AVANCE", descripcion: "Se pidió el repuesto", created_by: "u1", created_at: "2026-12-01T10:00:00Z" },
      ],
    })
    const [cabecera, fila] = lineas(archivos["ordenes_historial.csv"])
    expect(cabecera.split(",").slice(0, 2)).toEqual(["codigo_orden", "usuario"])
    expect(fila.startsWith("00007,Beto,")).toBe(true)
    expect(fila).toContain("Se pidió el repuesto")
  })

  it("no pisa una columna propia con el nombre buscado", async () => {
    const { archivos } = await exportar({
      proveedores: [{ id: "p1", organization_id: ORG, nombre: "Distribuidora Sur" }],
      inventario: [{ id: "i1", organization_id: ORG, nombre: "Funda", proveedor: "texto viejo", proveedor_id: "p1", search_vector: "x" }],
    })
    const [cabecera, fila] = lineas(archivos["inventario.csv"])
    expect(cabecera).not.toContain("search_vector")
    expect(fila).toContain("Distribuidora Sur")
    expect(fila).toContain("texto viejo")
  })

  it("no trae filas de otro taller", async () => {
    const { archivos } = await exportar({
      ordenes_servicio: [orden(1), orden(2, { organization_id: "otro", problema_reportado: "AJENA" })],
      repuestos_orden: [{ id: "r2", orden_id: "ord2", nombre: "AJENA" }],
      movimientos_caja: [{ id: "m1", organization_id: "otro", concepto: "AJENA" }],
    })
    expect(Object.values(archivos).join("\n")).not.toContain("AJENA")
  })

  it("devuelve los nombres de todo lo que escribió", async () => {
    const { archivos, nombres } = await exportar({})
    expect([...nombres].sort()).toEqual(Object.keys(archivos).sort())
    for (const n of ["ordenes.csv", "ordenes_historial.csv", "inventario.csv", "presupuestos_items.csv", "vehiculos.csv", "caja_movimientos.csv"]) {
      expect(nombres).toContain(n)
    }
  })

  it.each(["ordenes_servicio", "orden_eventos", "movimientos_inventario"])("un error en %s corta el respaldo", async (tabla) => {
    await expect(exportar({}, { [tabla]: "caída" })).rejects.toThrow(`${tabla}: caída`)
  })
})

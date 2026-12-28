// @vitest-environment node
import { describe, it, expect } from "vitest"
import { resumirCostos, type CostoReclamo } from "@/lib/garantias/costos"
import { fechasDeEstado } from "@/lib/garantias/rma"

const r = (over: Partial<CostoReclamo>): CostoReclamo => ({
  id: "r", fecha: "2026-12-10", estado: "RESUELTO", origen: "REPARACION", causa: "MISMA_FALLA", tipoResolucion: "REINGRESO",
  descripcion: "x", equipo: null, ordenId: null, ordenNumero: null, ventaId: null, ventaNumero: null, reingresoId: null,
  reingresoNumero: null, tecnicoId: "t1", tecnico: "Ana", repuestos: 0, manoObra: 0, manoObraEstimada: false, cobrado: 0,
  costo: 0, sinDatos: false, proveedores: [], ...over,
})

describe("resumirCostos", () => {
  it("sin facturación no inventa un porcentaje", () => {
    expect(resumirCostos([r({ costo: 100 })], 0).porcentaje).toBeNull()
    expect(resumirCostos([r({ costo: 100 })], -50).porcentaje).toBeNull()
  })

  it("recuperar más de lo que costó deja el neto en cero", () => {
    const x = resumirCostos([r({ costo: 50, proveedores: [{ proveedorId: "p", proveedor: "P", estado: "ACREDITADO", reclamado: 50, recuperado: 80 }] })], 1000)
    expect(x).toMatchObject({ bruto: 50, recuperado: 80, neto: 0, porcentaje: 0 })
  })

  it("lo estimado no supera el costo que quedó después de cobrarle al cliente", () => {
    expect(resumirCostos([r({ manoObra: 100, manoObraEstimada: true, cobrado: 70, costo: 30 })], 0).estimado).toBe(30)
  })

  it("desgloses: los más caros primero, y suman el total", () => {
    const x = resumirCostos(
      [
        r({ costo: 10.1 }),
        r({ costo: 20.2 }),
        r({ costo: 90, tecnicoId: "t2", tecnico: "Beto", causa: null }),
        r({ costo: 5, origen: "VENTA", tecnicoId: null, tecnico: null, tipoResolucion: "CAMBIO", causa: "FALLA_NUEVA" }),
      ],
      1000
    )
    expect(x.porTecnico.map((f) => [f.etiqueta, f.cantidad, f.costo])).toEqual([["Beto", 1, 90], ["Ana", 2, 30.3], ["Ventas (sin técnico)", 1, 5]])
    for (const d of [x.porTecnico, x.porCausa, x.porTipo]) expect(d.reduce((s, f) => s + f.costo, 0)).toBeCloseTo(x.bruto, 2)
    expect(x.porCausa[0].etiqueta).toBe("Sin causa cargada")
  })

  it("por proveedor: pendiente es solo lo que no respondió", () => {
    const p = (estado: any, reclamado: number, recuperado = 0) => ({ proveedorId: "p", proveedor: "P", estado, reclamado, recuperado })
    const x = resumirCostos([r({ proveedores: [p("ENVIADO", 10), p("PENDIENTE", 5), p("RECHAZADO", 20), p("REEMPLAZADO", 30, 25)] })], 0)
    expect(x.porProveedor).toEqual([{ clave: "p", etiqueta: "P", cantidad: 4, reclamado: 65, recuperado: 25, pendiente: 15 }])
  })
})

describe("fechasDeEstado", () => {
  const hoy = "2026-12-20"
  it("completa las que faltan y borra las que no corresponden", () => {
    expect(fechasDeEstado("PENDIENTE", { envio: "2026-12-01", respuesta: "2026-12-02", hoy })).toEqual({ fecha_envio: null, fecha_respuesta: null })
    expect(fechasDeEstado("ENVIADO", { envio: null, respuesta: "2026-12-02", hoy })).toEqual({ fecha_envio: hoy, fecha_respuesta: null })
    expect(fechasDeEstado("RECHAZADO", { envio: "2026-12-01", hoy })).toEqual({ fecha_envio: "2026-12-01", fecha_respuesta: hoy })
  })
  it("cargar solo la respuesta, en el pasado, no deja el envío después", () => {
    expect(fechasDeEstado("ACREDITADO", { respuesta: "2026-12-05", hoy })).toEqual({ fecha_envio: "2026-12-05", fecha_respuesta: "2026-12-05" })
  })
})

/**
 * Totales y desgloses del costo de las garantías (tanda C, migración 446).
 * El costo de cada reclamo lo calcula costos_garantias() en la base; acá solo
 * se suma. Sin dependencias de servidor.
 */
import { CAUSA_RECLAMO_INFO, esCausaReclamo } from "./cobertura"
import { RESOLUCION_INFO, esTipoResolucion, type TipoResolucion } from "./resolucion"
import { rmaRespondido, type EstadoRma } from "./rma"

export interface CostoReclamo {
  id: string
  fecha: string
  estado: string
  origen: "REPARACION" | "VENTA"
  causa: string | null
  tipoResolucion: TipoResolucion | null
  descripcion: string
  equipo: string | null
  ordenId: string | null
  ordenNumero: string | null
  ventaId: string | null
  ventaNumero: string | null
  reingresoId: string | null
  reingresoNumero: string | null
  tecnicoId: string | null
  tecnico: string | null
  repuestos: number
  manoObra: number
  manoObraEstimada: boolean
  /** Lo que se le cobró al cliente en el re-ingreso. */
  cobrado: number
  costo: number
  /** El costo no se puede saber: cuenta 0. */
  sinDatos: boolean
  proveedores: {
    proveedorId: string | null
    proveedor: string
    estado: EstadoRma
    reclamado: number | null
    recuperado: number
  }[]
}

export interface RmaPendiente {
  id: string
  reclamoId: string
  proveedor: string
  descripcion: string
  estado: EstadoRma
  reclamado: number | null
  fechaEnvio: string | null
  creado: string
  ordenId: string | null
  ordenNumero: string | null
  ventaId: string | null
  ventaNumero: string | null
}

export interface FilaDesglose {
  clave: string
  etiqueta: string
  cantidad: number
  costo: number
}

export interface FilaProveedor {
  clave: string
  etiqueta: string
  cantidad: number
  reclamado: number
  recuperado: number
  /** Reclamado y todavía sin respuesta. */
  pendiente: number
}

export interface ResumenCostos {
  bruto: number
  recuperado: number
  neto: number
  /** Neto sobre lo facturado, en %. null si no se facturó nada. */
  porcentaje: number | null
  facturado: number
  /** Cuánto del bruto es mano de obra estimada. */
  estimado: number
  sinDatos: number
  cantidad: number
  porTecnico: FilaDesglose[]
  porCausa: FilaDesglose[]
  porTipo: FilaDesglose[]
  porProveedor: FilaProveedor[]
}

export interface RespuestaCostos {
  periodo: { id: string; etiqueta: string; desde: string; hasta: string }
  resumen: ResumenCostos
  reclamos: CostoReclamo[]
  pendientes: (RmaPendiente & { dias: number })[]
}

const redondear = (n: number) => Math.round(n * 100) / 100

function desglosar(reclamos: CostoReclamo[], de: (r: CostoReclamo) => [clave: string, etiqueta: string]): FilaDesglose[] {
  const mapa = new Map<string, FilaDesglose>()
  for (const r of reclamos) {
    const [clave, etiqueta] = de(r)
    const f = mapa.get(clave) ?? { clave, etiqueta, cantidad: 0, costo: 0 }
    f.cantidad++
    f.costo = redondear(f.costo + r.costo)
    mapa.set(clave, f)
  }
  return [...mapa.values()].sort((a, b) => b.costo - a.costo || b.cantidad - a.cantidad || a.etiqueta.localeCompare(b.etiqueta, "es"))
}

export function resumirCostos(reclamos: CostoReclamo[], facturado: number): ResumenCostos {
  const bruto = redondear(reclamos.reduce((s, r) => s + r.costo, 0))
  const proveedores = new Map<string, FilaProveedor>()
  let recuperado = 0
  for (const p of reclamos.flatMap((r) => r.proveedores)) {
    const clave = p.proveedorId ?? `nombre:${p.proveedor}`
    const f = proveedores.get(clave) ?? { clave, etiqueta: p.proveedor, cantidad: 0, reclamado: 0, recuperado: 0, pendiente: 0 }
    f.cantidad++
    f.reclamado = redondear(f.reclamado + (p.reclamado ?? 0))
    f.recuperado = redondear(f.recuperado + p.recuperado)
    if (!rmaRespondido(p.estado)) f.pendiente = redondear(f.pendiente + (p.reclamado ?? 0))
    recuperado = redondear(recuperado + p.recuperado)
    proveedores.set(clave, f)
  }
  // Recuperar más de lo que costó no es un costo negativo.
  const neto = Math.max(redondear(bruto - recuperado), 0)
  return {
    bruto,
    recuperado,
    neto,
    porcentaje: facturado > 0 ? (neto / facturado) * 100 : null,
    facturado: redondear(facturado),
    // Lo cobrado al cliente ya bajó el costo: no puede haber más estimado que costo.
    estimado: redondear(reclamos.reduce((s, r) => s + (r.manoObraEstimada ? Math.min(r.manoObra, r.costo) : 0), 0)),
    sinDatos: reclamos.filter((r) => r.sinDatos).length,
    cantidad: reclamos.length,
    porTecnico: desglosar(reclamos, (r) =>
      r.origen === "VENTA" ? ["venta", "Ventas (sin técnico)"] : [r.tecnicoId ?? "sin", r.tecnico ?? "Sin técnico asignado"]
    ),
    porCausa: desglosar(reclamos, (r) =>
      esCausaReclamo(r.causa) ? [r.causa, CAUSA_RECLAMO_INFO[r.causa].label] : ["sin", "Sin causa cargada"]
    ),
    porTipo: desglosar(reclamos, (r) =>
      esTipoResolucion(r.tipoResolucion) ? [r.tipoResolucion, RESOLUCION_INFO[r.tipoResolucion].label] : ["sin", "Sin definir"]
    ),
    porProveedor: [...proveedores.values()].sort((a, b) => b.reclamado - a.reclamado || a.etiqueta.localeCompare(b.etiqueta, "es")),
  }
}

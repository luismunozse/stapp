/**
 * Reparte lo cobrado entre servicios (mano de obra) y repuestos, para las
 * organizaciones que cuentan como ingreso solo los servicios (migración 457).
 * Funciones puras: las lecturas están en lib/reportes/ingresos-solo-servicios.ts.
 *
 * Regla general: en una orden o un presupuesto, lo que no figura como repuesto
 * es mano de obra (muchas órdenes tienen solo el total escrito a mano). En una
 * venta de mostrador es al revés: lo que no dice "mano de obra" es un producto.
 */
import { precioVentaRepuesto } from "@/lib/db-utils"
import { cotizacionesVigentes, type CotizacionDeOrden } from "@/lib/servicios/suma-lineas-orden"

export const CLASES_RENGLON = ["SERVICIO", "REPUESTO"] as const
export type ClaseRenglon = (typeof CLASES_RENGLON)[number]

type Numero = number | string | null | undefined

export interface Reparto {
  servicios: number
  repuestos: number
  /** La parte de `repuestos` que tiene costo cargado: la única que da ganancia. */
  repuestosConCosto: number
  costoRepuestos: number
}

export interface Composicion extends Reparto {
  /** Suma de servicios y repuestos. */
  total: number
  /** Líneas de repuesto sin costo cargado (ids). */
  sinCosto: string[]
}

export const repartoVacio = (): Reparto => ({
  servicios: 0,
  repuestos: 0,
  repuestosConCosto: 0,
  costoRepuestos: 0,
})

export function sumarReparto(destino: Reparto, r: Reparto, signo: 1 | -1 = 1): void {
  destino.servicios += signo * r.servicios
  destino.repuestos += signo * r.repuestos
  destino.repuestosConCosto += signo * r.repuestosConCosto
  destino.costoRepuestos += signo * r.costoRepuestos
}

/** Venta de los repuestos con costo cargado menos ese costo. */
export const gananciaRepuestos = (r: Reparto) => r.repuestosConCosto - r.costoRepuestos

const num = (n: Numero) => Number(n) || 0

function normalizar(texto: string | null | undefined): string {
  return (texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

/** "Mano de obra", "Mano de obra cambio de embrague". No "Mano de obra y repuestos". */
function esManoDeObra(descripcion: string | null | undefined): boolean {
  const d = normalizar(descripcion)
  return /^mano de obra\b/.test(d) && !/repuesto|material/.test(d)
}

export interface RenglonClasificable {
  clase?: string | null
  descripcion?: string | null
  inventario_id?: string | null
  servicio_id?: string | null
  tipo_repuesto?: string | null
}

/** Clase de un renglón: la marca de la persona manda; si no hay, se deduce. null = no se sabe. */
export function claseDeRenglon(r: RenglonClasificable): ClaseRenglon | null {
  if (r.clase === "SERVICIO" || r.clase === "REPUESTO") return r.clase
  if (r.inventario_id) return "REPUESTO"
  if (r.tipo_repuesto && r.tipo_repuesto !== "NO_APLICA") return "REPUESTO"
  if (r.servicio_id) return "SERVICIO"
  return esManoDeObra(r.descripcion) ? "SERVICIO" : null
}

export interface ItemPresupuesto extends RenglonClasificable {
  id?: string
  cantidad?: Numero
  subtotal?: Numero
  costo_unitario?: Numero
}

export interface ServicioDeOrden {
  servicio_id?: string | null
  nombre?: string | null
  cantidad?: Numero
  precio_unitario?: Numero
  incluido_en_presupuesto?: boolean | null
}

export interface RepuestoDeOrden {
  id: string
  inventario_id?: string | null
  nombre?: string | null
  cantidad?: Numero
  /** COSTO unitario. */
  precio_unitario?: Numero
  /** Lo que se le cobra al cliente. */
  precio_venta_unitario?: Numero
  incluido_en_presupuesto?: boolean | null
}

export interface OrdenAComponer {
  presupuesto?: Numero
  costo_final?: Numero
  /** Descuento hecho al cobrar: baja lo que hay que pagar, no las líneas. */
  descuento_cobro?: Numero
  cotizaciones?: Array<CotizacionDeOrden & { items_cotizacion?: ItemPresupuesto[] | null }> | null
  servicios_orden?: ServicioDeOrden[] | null
  repuestos_orden?: RepuestoDeOrden[] | null
}

/** Acumulador: agrega un repuesto cobrado a `cobrado`, con costo o sin él. */
function agregarRepuesto(c: Composicion, id: string, cobrado: number, costo: number) {
  c.repuestos += cobrado
  if (costo > 0) {
    c.repuestosConCosto += cobrado
    c.costoRepuestos += costo
  } else if (cobrado > 0) {
    c.sinCosto.push(id)
  }
}

const nuevaComposicion = (): Composicion => ({ ...repartoVacio(), total: 0, sinCosto: [] })

function cerrar(c: Composicion): Composicion {
  c.total = c.servicios + c.repuestos
  return c
}

/**
 * De qué está hecho el monto de una orden.
 *   - Presupuestos vigentes: cada renglón pesa su parte del total (el descuento
 *     general y el IVA se reparten parejo).
 *   - Servicios y repuestos que suman aparte: tal cual.
 *   - Los marcados "incluido en el presupuesto" no suman, pero ayudan a saber
 *     qué hay adentro: prestan su costo al renglón que les corresponde o se
 *     descuentan de los renglones sin marcar.
 *   - Lo que queda sin marcar es mano de obra. También la diferencia, si el monto
 *     de la orden es mayor que sus líneas; si es menor (descuento), se achica
 *     todo en proporción.
 */
export function componerOrden(orden: OrdenAComponer): Composicion {
  const c = nuevaComposicion()
  // Lo que nadie marcó: puede traer adentro un repuesto incluido; el resto es mano de obra.
  let sinMarcar = 0
  const vigentes = cotizacionesVigentes(orden.cotizaciones)
  const hayPresupuesto = vigentes.length > 0
  const servicios = orden.servicios_orden || []
  const repuestos = orden.repuestos_orden || []
  const incluidos = hayPresupuesto ? repuestos.filter((r) => r.incluido_en_presupuesto) : []
  const usados = new Set<string>()

  // El repuesto de la orden que corresponde a un renglón del presupuesto.
  const repuestoDe = (item: ItemPresupuesto) =>
    incluidos.find(
      (r) =>
        !usados.has(r.id) &&
        ((!!item.inventario_id && item.inventario_id === r.inventario_id) ||
          (!!normalizar(item.descripcion) && normalizar(item.descripcion) === normalizar(r.nombre)))
    )
  const costoDe = (r: RepuestoDeOrden) => num(r.cantidad) * num(r.precio_unitario)

  for (const cot of vigentes) {
    const items = cot.items_cotizacion || []
    const suma = items.reduce((s, i) => s + num(i.subtotal), 0)
    if (suma <= 0) {
      sinMarcar += num(cot.total)
      continue
    }
    const factor = num(cot.total) / suma
    items.forEach((item, i) => {
      const cobrado = num(item.subtotal) * factor
      let clase = claseDeRenglon(item)
      const par = clase === "SERVICIO" ? undefined : repuestoDe(item)
      if (!clase && par) clase = "REPUESTO"
      if (clase === "SERVICIO") c.servicios += cobrado
      else if (clase === "REPUESTO") {
        if (par) usados.add(par.id)
        const propio = num(item.cantidad) * num(item.costo_unitario)
        agregarRepuesto(c, item.id ?? `${cot.id}-${i}`, cobrado, propio || (par ? costoDe(par) : 0))
      } else sinMarcar += cobrado
    })
  }

  // Incluidos sin renglón propio: el presupuesto los trae mezclados en otro.
  for (const r of incluidos) {
    if (usados.has(r.id) || sinMarcar <= 0) continue
    const venta = num(r.cantidad) * (precioVentaRepuesto({ precioVentaUnitario: r.precio_venta_unitario, precioUnitario: r.precio_unitario }) ?? 0)
    if (venta <= 0) continue
    const cobrado = Math.min(venta, sinMarcar)
    sinMarcar -= cobrado
    agregarRepuesto(c, r.id, cobrado, costoDe(r))
  }

  for (const s of servicios) {
    if (hayPresupuesto && s.incluido_en_presupuesto) continue
    c.servicios += num(s.cantidad) * num(s.precio_unitario)
  }
  for (const r of repuestos) {
    if (hayPresupuesto && r.incluido_en_presupuesto) continue
    const venta = precioVentaRepuesto({ precioVentaUnitario: r.precio_venta_unitario, precioUnitario: r.precio_unitario }) ?? 0
    // Un repuesto que no se cobra (0) no es ingreso, pero su costo sí se pierde.
    agregarRepuesto(c, r.id, num(r.cantidad) * venta, costoDe(r))
  }

  c.servicios += sinMarcar

  const lineas = c.servicios + c.repuestos
  const monto = num(orden.costo_final) || num(orden.presupuesto) || lineas
  if (monto > lineas) c.servicios += monto - lineas
  // Lo que de verdad se paga, contra la suma de todas las partes.
  const partes = Math.max(monto, lineas)
  const aPagar = monto - num(orden.descuento_cobro)
  if (aPagar > 0 && aPagar < partes) {
    const f = aPagar / partes
    c.servicios *= f
    c.repuestos *= f
    c.repuestosConCosto *= f
  }
  return cerrar(c)
}

export interface ItemDeVenta {
  id: string
  inventario_id?: string | null
  descripcion?: string | null
  cantidad?: Numero
  subtotal?: Numero
  costo_unitario_snapshot?: Numero
}

/** De qué está hecha una venta de mostrador: mano de obra si lo dice; si no, un producto, aunque esté escrito a mano. */
export function componerVenta(items: ItemDeVenta[] | null | undefined): Composicion {
  const c = nuevaComposicion()
  for (const item of items || []) {
    const cobrado = num(item.subtotal)
    const clase = claseDeRenglon({ inventario_id: item.inventario_id, descripcion: item.descripcion })
    if (clase === "SERVICIO") c.servicios += cobrado
    else agregarRepuesto(c, item.id, cobrado, num(item.cantidad) * num(item.costo_unitario_snapshot))
  }
  return cerrar(c)
}

/**
 * Reparte `monto` en la proporción de `comp`. `pagado` es la parte de la orden
 * o venta que ese monto representa (1 = toda): define cuánto del costo le toca,
 * así una seña del 30 % se lleva el 30 % del costo de los repuestos.
 */
export function repartir(comp: Composicion | undefined, monto: number, pagado = 1): Reparto {
  if (!comp || comp.total <= 0) return { ...repartoVacio(), servicios: monto }
  const f = monto / comp.total
  const repuestos = comp.repuestos * f
  return {
    // Por diferencia: la suma de las dos partes es siempre el monto.
    servicios: comp.servicios > 0 ? monto - repuestos : 0,
    repuestos,
    repuestosConCosto: comp.repuestosConCosto * f,
    costoRepuestos: comp.costoRepuestos * Math.min(1, Math.max(0, pagado)),
  }
}

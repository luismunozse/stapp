/**
 * Mantenimiento programado: qué se hace, a quién y cada cuánto. Lo usan las
 * rutas, la ficha del cliente y la tarea que genera las órdenes.
 */
import { z } from "zod"
import type { MonedaExtranjera } from "@/lib/currency/convert"
import { aplicarDescuento, descuentoClientePct } from "@/lib/precios"
import { buscarVariante, leerVariantes, nombreConVariante } from "@/lib/servicios/variantes"
import { FRECUENCIAS } from "./fechas"

export const MANTENIMIENTO_SELECT =
  "*, servicios(id, nombre, precio, moneda, variantes, deleted_at), clientes(nombre, tipo_precio, descuento_pct), " +
  "tecnico:users!mantenimientos_tecnico_id_fkey(id, nombre)"

const fechaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Elegí una fecha")
  .refine((f) => {
    const d = new Date(`${f}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f
  }, "Esa fecha no existe")

export const mantenimientoSchema = z.object({
  clienteId: z.string().min(1, "Falta el cliente"),
  servicioId: z.string().min(1, "Elegí un servicio"),
  variante: z.string().trim().min(1).max(80).nullish(),
  tipoDispositivo: z.string().min(1, "Elegí el tipo de equipo"),
  descripcion: z.string().trim().min(1, "Escribí a qué se le hace el mantenimiento").max(120, "Máximo 120 caracteres"),
  /** En la moneda del servicio. Sin dato = el precio de la lista. */
  precioFijo: z.number().min(0, "El precio no puede ser negativo").max(9_999_999_999).nullish(),
  tecnicoId: z.string().min(1).nullish(),
  proximaFecha: fechaSchema,
  cadaMeses: z.number().refine((n) => (FRECUENCIAS as readonly number[]).includes(n), "Elegí cada cuánto se repite"),
})

/** La fecha viaja solo si se la cambió: la ficha pudo quedar abierta de antes de que se creara la orden. */
export const mantenimientoEditSchema = mantenimientoSchema.omit({ clienteId: true }).partial({ proximaFecha: true })

export interface Mantenimiento {
  id: string
  sucursalId: string | null
  servicioId: string | null
  /** Nombre del servicio con el modelo, o null si ya no está en la lista. */
  servicio: string | null
  variante: string | null
  tipoDispositivo: string
  descripcion: string
  /** Precio que tendría la orden hoy, en `moneda` (null = moneda local). */
  precio: number | null
  moneda: MonedaExtranjera | null
  precioFijo: number | null
  tecnicoId: string | null
  tecnico: string | null
  diaDelMes: number
  cadaMeses: number
  proximaFecha: string
  activo: boolean
  /** Venció y no se pudo crear la orden porque el plan no tenía lugar. */
  sinCupo: boolean
}

export interface PrecioMantenimiento {
  precio: number
  moneda: MonedaExtranjera | null
  /** El servicio cambió de moneda después de fijar el precio, así que se usa el de la lista. */
  fijoDescartado: boolean
  /** El modelo elegido ya no está en el servicio, así que se usa el precio general. */
  varianteFaltante: boolean
  variante: string | null
}

/** Precio de la orden que se generaría ahora, o null si el servicio ya no está en la lista. */
export function precioDeMantenimiento(fila: any): PrecioMantenimiento | null {
  const servicio = fila.servicios
  if (!servicio || servicio.deleted_at) return null
  const moneda = (servicio.moneda ?? null) as MonedaExtranjera | null
  const variante = fila.variante ? buscarVariante(leerVariantes(servicio.variantes), fila.variante) : null
  const comun = { moneda, variante: variante?.nombre ?? null, varianteFaltante: !!fila.variante && !variante }

  const hayFijo = fila.precio_fijo !== null && fila.precio_fijo !== undefined
  const mismaMoneda = (fila.precio_fijo_moneda ?? null) === moneda
  if (hayFijo && mismaMoneda) return { ...comun, precio: Number(fila.precio_fijo), fijoDescartado: false }

  const lista = variante?.precio ?? Number(servicio.precio)
  const pct = descuentoClientePct({
    tipoPrecio: fila.clientes?.tipo_precio,
    descuentoPct: fila.clientes?.descuento_pct == null ? null : Number(fila.clientes.descuento_pct),
  })
  return { ...comun, precio: pct > 0 ? aplicarDescuento(lista, pct) : lista, fijoDescartado: hayFijo }
}

export function formatMantenimiento(fila: any): Mantenimiento {
  const p = precioDeMantenimiento(fila)
  return {
    id: fila.id,
    sucursalId: fila.sucursal_id ?? null,
    servicioId: fila.servicio_id ?? null,
    servicio: p ? nombreConVariante(fila.servicios.nombre, p.variante) : null,
    variante: fila.variante ?? null,
    tipoDispositivo: fila.tipo_dispositivo,
    descripcion: fila.descripcion,
    precio: p?.precio ?? null,
    moneda: p?.moneda ?? null,
    precioFijo: p && !p.fijoDescartado && fila.precio_fijo != null ? Number(fila.precio_fijo) : null,
    tecnicoId: fila.tecnico_id ?? null,
    tecnico: fila.tecnico?.nombre ?? null,
    diaDelMes: fila.dia_del_mes,
    cadaMeses: fila.cada_meses,
    proximaFecha: fila.proxima_fecha,
    activo: fila.activo,
    sinCupo: fila.aviso_sin_cupo_fecha != null && fila.aviso_sin_cupo_fecha === fila.proxima_fecha,
  }
}

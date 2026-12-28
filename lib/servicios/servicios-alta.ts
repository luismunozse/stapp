/**
 * Servicios del catálogo elegidos mientras se crea la orden. Todavía no hay
 * orden, así que el formulario los guarda acá y viajan en el mismo pedido que
 * la crea.
 *
 * Una línea guarda lo que decía el catálogo y lo que decidió la persona; el
 * precio se calcula. Así, si después cambia el cliente (mayorista) o el equipo
 * (precio por modelo), el precio lo sigue sin volver a elegir el servicio.
 */
import { z } from "zod"
import type { MonedaExtranjera } from "@/lib/currency/convert"
import { aplicarDescuento, round2 } from "@/lib/precios"
import { buscarVariante, nombreConVariante, varianteParaEquipo, type VarianteServicio } from "@/lib/servicios/variantes"

export const MAX_SERVICIOS_ALTA = 50

/** Servicio tal como lo devuelve GET /api/servicios (lo que se usa acá). */
export interface ServicioDeCatalogo {
  id: string
  nombre: string
  precio: number
  moneda: MonedaExtranjera | null
  variantes: VarianteServicio[]
}

const servicioAltaSchema = z.object({
  servicioId: z.string().min(1),
  nombre: z.string(),
  /** Precio general de la lista, en `moneda` (null = moneda local). */
  precio: z.number().min(0),
  moneda: z.enum(["USD", "EUR"]).nullable(),
  variantes: z.array(z.object({ nombre: z.string(), precio: z.number().min(0) })),
  /** "auto" = el modelo que coincida con el equipo; null = precio general, elegido a mano. */
  variante: z.union([z.literal("auto"), z.null(), z.object({ nombre: z.string() })]),
  cantidad: z.number().int().positive(),
  /** Precio escrito a mano; null = el de la lista. */
  precioManual: z.number().min(0).nullable(),
})

export type ServicioAlta = z.infer<typeof servicioAltaSchema>

export function servicioAltaDesdeCatalogo(s: ServicioDeCatalogo): ServicioAlta {
  return {
    servicioId: s.id,
    nombre: s.nombre,
    precio: s.precio,
    moneda: s.moneda,
    variantes: s.variantes,
    variante: "auto",
    cantidad: 1,
    precioManual: null,
  }
}

export interface ServicioAltaResuelto {
  /** Nombre de la línea, con el modelo si tiene: "Cambio de pantalla – iPhone 12". */
  nombre: string
  variante: string | null
  /** true si el modelo salió del equipo de la orden. */
  autoelegida: boolean
  precioLista: number
  /** Precio unitario que va a la orden, en la moneda del servicio. */
  precio: number
}

export function resolverServicioAlta(l: ServicioAlta, equipo: string, descuentoPct: number): ServicioAltaResuelto {
  const autoelegida = l.variante === "auto"
  const variante =
    l.variante === "auto"
      ? varianteParaEquipo(l.variantes, equipo)
      : l.variante
        ? buscarVariante(l.variantes, l.variante.nombre)
        : null
  const precioLista = variante?.precio ?? l.precio
  return {
    nombre: nombreConVariante(l.nombre, variante?.nombre),
    variante: variante?.nombre ?? null,
    autoelegida: autoelegida && variante !== null,
    precioLista,
    precio: l.precioManual ?? (descuentoPct > 0 ? aplicarDescuento(precioLista, descuentoPct) : precioLista),
  }
}

/**
 * Suma de los servicios en moneda local, o null si alguno está en una divisa que
 * no se puede convertir (`aLocal` devuelve null): sin ese dato no hay suma.
 */
export function totalServiciosAlta(
  lineas: ServicioAlta[],
  equipo: string,
  descuentoPct: number,
  aLocal: (monto: number, moneda: MonedaExtranjera | null) => number | null
): number | null {
  let total = 0
  for (const l of lineas) {
    const unitario = aLocal(resolverServicioAlta(l, equipo, descuentoPct).precio, l.moneda)
    if (unitario === null) return null
    total += round2(unitario) * l.cantidad
  }
  return round2(total)
}

/**
 * Presupuesto del formulario cuando cambia la suma de los servicios. Es la misma
 * regla que aplica la base al cargar una línea en una orden ya creada
 * (sincronizar_monto_lineas_orden, migración 425): vacío o igual a la suma
 * anterior, sigue a la suma; escrito a mano, no se toca.
 */
export function presupuestoConServicios(
  actual: number | null | undefined,
  sumaAnterior: number,
  sumaNueva: number
): number | undefined {
  const vacio = actual == null || Number.isNaN(actual) || actual === 0
  if (vacio || Math.abs(actual - sumaAnterior) < 0.005) return sumaNueva > 0 ? sumaNueva : undefined
  return actual
}

/** Lo que recibe POST /api/ordenes por cada servicio. */
export const servicioParaAltaSchema = z.object({
  servicioId: z.string().min(1),
  cantidad: z.number().int().positive("La cantidad debe ser mayor a cero"),
  variante: z.string().trim().min(1).max(80).optional(),
  precioUnitario: z.number().min(0).optional(),
  /** Servicio con precio en divisa: el precio en esa divisa. */
  precioOrigen: z.number().min(0).optional(),
})

export type ServicioParaAlta = z.infer<typeof servicioParaAltaSchema>

export function serviciosAltaParaEnviar(lineas: ServicioAlta[], equipo: string, descuentoPct: number): ServicioParaAlta[] {
  return lineas.map((l) => {
    const r = resolverServicioAlta(l, equipo, descuentoPct)
    return {
      servicioId: l.servicioId,
      cantidad: l.cantidad,
      ...(r.variante ? { variante: r.variante } : {}),
      ...(l.moneda ? { precioOrigen: r.precio } : { precioUnitario: r.precio }),
    }
  })
}

/** Servicios de un borrador guardado; si es de antes de que existieran o tiene otra forma, ninguno. */
export function sanearServiciosBorrador(valor: unknown): ServicioAlta[] {
  const r = z.array(servicioAltaSchema).max(MAX_SERVICIOS_ALTA).safeParse(valor)
  return r.success ? r.data : []
}

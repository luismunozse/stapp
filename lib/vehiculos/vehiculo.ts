import { z } from "zod"

/**
 * Vehículos con ficha propia (migración 454). Puro: lo importan el servidor y las pantallas.
 */

/** Motos y bicicletas quedan afuera: su identificador puede ser el motor o el cuadro. */
export function rubroConVehiculos(rubro: string | null | undefined): boolean {
  return rubro === "automotor"
}

/**
 * Patente comparable: "ab 123-cd" → "AB123CD". null si no parece una patente
 * ("s/n", "no tiene"). Misma regla que normalizar_patente() en la base.
 */
export function normalizarPatente(valor: string | null | undefined): string | null {
  const limpia = (valor ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase()
  return /^[A-Z0-9]{5,10}$/.test(limpia) && /[0-9]/.test(limpia) ? limpia : null
}

const texto = (max: number) =>
  z.string().trim().max(max, `Máximo ${max} caracteres`).nullable().optional().transform((v) => (v === "" ? null : v))

const camposVehiculo = {
  patente: z.string({ error: "La patente es requerida" }).transform((v, ctx) => {
    const patente = normalizarPatente(v)
    if (!patente) {
      ctx.addIssue({ code: "custom", message: "Revisá la patente: van de 5 a 10 letras y números" })
      return z.NEVER
    }
    return patente
  }),
  clienteId: z.string().min(1).nullable().optional(),
  tipo: texto(50),
  marca: texto(100),
  modelo: texto(100),
  anio: texto(10),
  kilometraje: z
    .number({ error: "El kilometraje tiene que ser un número" })
    .int("El kilometraje va sin decimales")
    .min(0, "El kilometraje no puede ser negativo")
    .max(9_999_999, "Revisá el kilometraje")
    .nullable()
    .optional(),
  combustible: texto(50),
  chasis: texto(50),
  notas: texto(1000),
}

export const vehiculoSchema = z.object(camposVehiculo)
export const vehiculoEditSchema = z.object(camposVehiculo).partial()

export type VehiculoInput = z.infer<typeof vehiculoSchema>

export interface Vehiculo {
  id: string
  patente: string
  clienteId: string | null
  cliente: { id: string; nombre: string } | null
  tipo: string | null
  marca: string | null
  modelo: string | null
  anio: string | null
  kilometraje: number | null
  combustible: string | null
  chasis: string | null
  notas: string | null
  createdAt: string
}

/** Sin teléfono a propósito: hay técnicos que no pueden verlo (416). */
export const VEHICULO_SELECT =
  "id, patente, cliente_id, tipo, marca, modelo, anio, kilometraje, combustible, chasis, notas, created_at, clientes (id, nombre)"

export function formatVehiculo(v: any): Vehiculo {
  return {
    id: v.id,
    patente: v.patente,
    clienteId: v.cliente_id ?? null,
    cliente: v.clientes ? { id: v.clientes.id, nombre: v.clientes.nombre } : null,
    tipo: v.tipo ?? null,
    marca: v.marca ?? null,
    modelo: v.modelo ?? null,
    anio: v.anio ?? null,
    kilometraje: v.kilometraje ?? null,
    combustible: v.combustible ?? null,
    chasis: v.chasis ?? null,
    notas: v.notas ?? null,
    createdAt: v.created_at,
  }
}

/** Columnas de la base. Solo las claves presentes: en una edición, lo ausente no se toca. */
export function columnasVehiculo(data: Partial<VehiculoInput>): Record<string, unknown> {
  const { clienteId, ...resto } = data
  const columnas: Record<string, unknown> = { ...resto, cliente_id: clienteId }
  return Object.fromEntries(Object.entries(columnas).filter(([, v]) => v !== undefined))
}

/** "Ford Fiesta 2015", o la patente si no hay nada cargado. */
export function nombreVehiculo(v: Pick<Vehiculo, "patente" | "marca" | "modelo" | "anio">): string {
  return [v.marca, v.modelo, v.anio].filter(Boolean).join(" ") || v.patente
}

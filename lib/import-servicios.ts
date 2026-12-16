import { normalizarTexto } from "@/lib/servicios/filtrar-servicios"

/** Fila ya validada por validateServicioRow. */
export interface ServicioImportData {
  codigo?: string | null
  nombre: string
  descripcion?: string | null
  categoria?: string | null
  precio: number
  duracionMin?: number
}

interface FilaValida {
  rowNumber: number
  row: unknown
  data: ServicioImportData
  sinPrecio?: boolean
}

export interface ServicioAInsertar extends FilaValida {
  codigo: string
}

export interface PlanImportServicios {
  toInsert: ServicioAInsertar[]
  skipped: Array<{ row: number; reason: string; data: unknown }>
}

/**
 * Decide qué filas se crean y cuáles se saltean. Un servicio se saltea si su
 * código o su nombre (sin tildes ni mayúsculas) ya están en el catálogo o
 * aparecieron antes en el mismo archivo: así, volver a subir el Excel
 * exportado, o el mismo archivo dos veces, no duplica nada. Las filas sin
 * código reciben el siguiente del patrón del catálogo (SRV-008, SRV-009...).
 *
 * `siguientesCodigos` se inyecta para poder probar esto sin la lógica de códigos.
 */
export function planImportServicios(
  filas: FilaValida[],
  existentes: Array<{ codigo: string; nombre: string }>,
  siguientesCodigos: (existentes: string[], cantidad: number) => string[],
): PlanImportServicios {
  const codigosUsados = new Set(existentes.map((s) => s.codigo.trim().toLowerCase()))
  const nombresUsados = new Set(existentes.map((s) => normalizarTexto(s.nombre)))
  const nombresEnArchivo = new Set<string>()
  const codigosEnArchivo = new Set<string>()

  const skipped: PlanImportServicios["skipped"] = []
  const aceptadas: Array<FilaValida & { codigo: string | null }> = []

  for (const fila of filas) {
    const codigo = (fila.data.codigo ?? "").trim() || null
    const nombre = normalizarTexto(fila.data.nombre)
    const saltear = (reason: string) => skipped.push({ row: fila.rowNumber, reason, data: fila.row })

    if (codigo && codigosUsados.has(codigo.toLowerCase())) {
      saltear("Ya existe un servicio con ese código")
      continue
    }
    if (codigo && codigosEnArchivo.has(codigo.toLowerCase())) {
      saltear("Código repetido dentro del archivo")
      continue
    }
    if (nombresUsados.has(nombre)) {
      saltear("Ya existe un servicio con ese nombre")
      continue
    }
    if (nombresEnArchivo.has(nombre)) {
      saltear("Nombre repetido dentro del archivo")
      continue
    }
    nombresEnArchivo.add(nombre)
    if (codigo) codigosEnArchivo.add(codigo.toLowerCase())
    aceptadas.push({ ...fila, codigo })
  }

  // Los códigos nuevos no chocan con el catálogo ni con los que trae el archivo.
  const sinCodigo = aceptadas.filter((f) => f.codigo === null).length
  const ocupados = [
    ...existentes.map((s) => s.codigo),
    ...aceptadas.flatMap((f) => (f.codigo ? [f.codigo] : [])),
  ]
  const nuevos = sinCodigo > 0 ? siguientesCodigos(ocupados, sinCodigo) : []

  let i = 0
  const toInsert = aceptadas.map((f) => ({ ...f, codigo: f.codigo ?? nuevos[i++] }))
  return { toInsert, skipped }
}

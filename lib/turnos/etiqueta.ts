/**
 * Qué se lee en el recuadro de un turno en la agenda.
 *
 * Por defecto, el cliente. En los rubros donde lo que entra al taller es un
 * vehículo (automotor, motos y bicicletas) el taller organiza el día por
 * vehículo: el recuadro muestra "Ford Fiesta · AB123CD" y el cliente queda
 * como dato secundario. Si el turno no tiene marca, modelo ni identificador,
 * vuelve a mostrar el cliente: un recuadro vacío no le sirve a nadie.
 */

const RUBROS_VEHICULO = new Set(["automotor", "motos-bicicletas"])

export function rubroAgendaPorVehiculo(rubro: string | null | undefined): boolean {
  return !!rubro && RUBROS_VEHICULO.has(rubro)
}

interface TurnoEtiquetable {
  marca?: string | null
  modelo?: string | null
  numeroSerie?: string | null
  cliente?: { nombre?: string | null } | null
  clienteSnapshot?: { nombre?: string | null } | null
}

export interface EtiquetaTurno {
  titulo: string
  /** Segunda línea: el cliente cuando el título es el vehículo. */
  subtitulo: string | null
}

export function etiquetaTurno(turno: TurnoEtiquetable, porVehiculo: boolean): EtiquetaTurno {
  const cliente = turno.cliente?.nombre?.trim() || turno.clienteSnapshot?.nombre?.trim() || "Sin cliente"
  if (!porVehiculo) return { titulo: cliente, subtitulo: null }

  const vehiculo = [turno.marca, turno.modelo].map((v) => v?.trim()).filter(Boolean).join(" ")
  const serie = turno.numeroSerie?.trim() || ""
  const titulo = [vehiculo, serie].filter(Boolean).join(" · ")
  if (!titulo) return { titulo: cliente, subtitulo: null }
  return { titulo, subtitulo: cliente }
}

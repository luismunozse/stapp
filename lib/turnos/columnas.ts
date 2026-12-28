export interface Tramo {
  /** Minutos desde la medianoche. */
  inicio: number
  fin: number
}

export interface LugarEnGrilla {
  /** Desde 0. */
  columna: number
  /** En cuántas columnas se reparte el ancho del día en ese rato. */
  columnas: number
}

/**
 * Reparte los turnos de un día para que los que se pisan se dibujen lado a lado.
 * Cada grupo de turnos superpuestos (también en cadena: A pisa a B y B a C) se
 * divide en la menor cantidad de columnas que alcanza; el resto del día no se
 * achica. Terminar justo cuando empieza el otro no es pisarse.
 *
 * Devuelve un lugar por tramo, en el mismo orden en que llegaron.
 */
export function repartirEnColumnas(tramos: Tramo[]): LugarEnGrilla[] {
  const lugares: LugarEnGrilla[] = tramos.map(() => ({ columna: 0, columnas: 1 }))
  const orden = tramos
    .map((_, i) => i)
    .sort((a, b) => tramos[a].inicio - tramos[b].inicio || tramos[b].fin - tramos[a].fin || a - b)

  let grupo: number[] = []
  /** Cuándo se libera cada columna del grupo. */
  let libres: number[] = []
  const cerrarGrupo = () => {
    for (const i of grupo) lugares[i].columnas = libres.length
    grupo = []
    libres = []
  }

  for (const i of orden) {
    const { inicio, fin } = tramos[i]
    if (libres.every((hasta) => hasta <= inicio)) cerrarGrupo()
    const libre = libres.findIndex((hasta) => hasta <= inicio)
    const columna = libre === -1 ? libres.length : libre
    libres[columna] = fin
    lugares[i].columna = columna
    grupo.push(i)
  }
  cerrarGrupo()

  return lugares
}

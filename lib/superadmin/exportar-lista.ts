import { toast } from "sonner"
import type { CSVColumn } from "@/lib/csv-export"
import { leerApi } from "@/lib/pedir-api"
import { todayInTimeZone } from "@/lib/timezone"

/** El máximo que devuelve `parsePagination` por página. */
const POR_PAGINA = 100

/** Todas las filas de una lista paginada del panel. Si falla una página, lanza: media lista no sirve. */
async function leerTodasLasPaginas<T>(url: string, filtros: Record<string, string>, campo: string): Promise<T[]> {
  const filas: T[] = []
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ ...filtros, page: String(page), limit: String(POR_PAGINA) })
    const respuesta: Record<string, unknown> = await leerApi(`${url}?${params}`)
    const pagina = (respuesta[campo] ?? []) as T[]
    filas.push(...pagina)
    if (pagina.length < POR_PAGINA || filas.length >= Number(respuesta.total)) return filas
  }
}

export async function bajarCSV<T extends object>(filas: T[], columnas: CSVColumn<T>[], archivo: string): Promise<void> {
  // Con import(): csv-export trae la librería de Excel, que no hace falta para ver la lista.
  const { arrayToCSV, downloadCSV } = await import("@/lib/csv-export")
  await downloadCSV(arrayToCSV(filas, columnas), `${archivo}-${todayInTimeZone()}.csv`)
}

/** Baja en CSV todo lo que cumple los filtros, no solo la página que se ve. */
export async function exportarLista<T extends object>(opciones: {
  url: string
  filtros: Record<string, string>
  campo: string
  columnas: CSVColumn<T>[]
  archivo: string
}): Promise<void> {
  try {
    const filas = await leerTodasLasPaginas<T>(opciones.url, opciones.filtros, opciones.campo)
    await bajarCSV(filas, opciones.columnas, opciones.archivo)
  } catch (error) {
    console.error("Error exportando la lista:", error)
    toast.error("No se pudo exportar. Probá de nuevo.")
  }
}

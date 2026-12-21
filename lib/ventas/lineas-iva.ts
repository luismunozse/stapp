/**
 * Filas de IVA de una pantalla de venta: una por tasa, de mayor a menor (el
 * orden de `porTasa`). Con una sola tasa sale la misma fila de siempre,
 * "IVA (21%)". Un grupo con IVA 0 no se muestra (ej. régimen EXENTO, donde
 * `porTasa` trae la tasa del negocio con IVA 0).
 */
import type { IvaPorTasa } from "./totales"

function tasaConComa(tasa: number): string {
  return String(tasa).replace(".", ",")
}

export function lineasIva(porTasa: IvaPorTasa[]): Array<{ label: string; monto: number }> {
  return porTasa
    .filter((g) => g.iva !== 0)
    .map((g) => ({ label: `IVA (${tasaConComa(g.tasa)}%)`, monto: g.iva }))
}

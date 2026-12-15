/**
 * Multimoneda S6, "Cambiar cotización" de una orden (REQ-4.5): cálculo puro de las líneas en
 * divisa con la cotización nueva. Siempre desde `precioOrigen`, nunca desde el local anterior.
 */
import { round2 } from "@/lib/ventas/totales"
import { convertirALocal } from "./convert"

export interface LineaDivisaOrden {
  tabla: "repuesto" | "servicio"
  id: string
  nombre: string
  cantidad: number
  precioOrigen: number
  /** Precio unitario local actual (precio_venta_unitario del repuesto, precio_unitario del servicio). */
  precioLocal: number
}

export interface LineaRecotizada extends LineaDivisaOrden {
  precioLocalNuevo: number
}

export interface VistaPreviaRecotizacion {
  lineas: LineaRecotizada[]
  /** Suma de las líneas en divisa (cantidad x unitario), antes y después. */
  subtotalDivisaAnterior: number
  subtotalDivisaNuevo: number
  diferencia: number
}

export function recotizarLineas(lineas: LineaDivisaOrden[], tipoCambio: number, unidad: number): VistaPreviaRecotizacion {
  const recotizadas = lineas.map((l) => ({ ...l, precioLocalNuevo: convertirALocal(l.precioOrigen, tipoCambio, unidad) }))
  const antes = round2(recotizadas.reduce((s, l) => s + l.cantidad * l.precioLocal, 0))
  const despues = round2(recotizadas.reduce((s, l) => s + l.cantidad * l.precioLocalNuevo, 0))
  return {
    lineas: recotizadas,
    subtotalDivisaAnterior: antes,
    subtotalDivisaNuevo: despues,
    diferencia: round2(despues - antes),
  }
}

/** Mensaje y status HTTP de los códigos de recotizar_orden (443). */
export function respuestaRecotizar(code: string | undefined): { status: number } {
  switch (code) {
    case "NO_ENCONTRADA":
      return { status: 404 }
    case "MOTIVO":
    case "COTIZACION_INVALIDA":
    case "MODO":
      return { status: 400 }
    default:
      return { status: 409 }
  }
}

import { NextResponse } from "next/server"
import { ESTADOS_MONTO_CERRADO, ESTADO_LABELS } from "@/lib/orden-state-machine"
import type { EstadoOrden } from "@/types"

/**
 * En una orden entregada o cancelada, tocar repuestos o servicios mueve cosas
 * que ya se cerraron: quitar un repuesto devuelve al stock una pieza que está
 * en el equipo del cliente y baja el costo sobre el que se calcula la comisión
 * todavía impaga. Esas correcciones quedan para un administrador.
 *
 * Devuelve la respuesta a retornar, o null si se puede seguir.
 */
export function bloqueoLineasOrdenCerrada(
  estado: string | null | undefined,
  role: string | null | undefined
): NextResponse | null {
  if (!estado || !ESTADOS_MONTO_CERRADO.includes(estado as EstadoOrden)) return null
  if (role === "ADMIN") return null
  const etiqueta = ESTADO_LABELS[estado as keyof typeof ESTADO_LABELS] ?? estado
  return NextResponse.json(
    {
      error: `La orden está en estado "${etiqueta}": solo un administrador puede modificar sus repuestos y servicios.`,
    },
    { status: 403 }
  )
}

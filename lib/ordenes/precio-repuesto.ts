import { NextResponse } from "next/server"

/**
 * El precio de venta de un repuesto en la orden lo decide solo un
 * administrador: cambia lo que se le cobra al cliente. Los demás roles agregan
 * repuestos con el precio del inventario. No alcanza a la carga de un repuesto
 * manual, que no tiene un precio previo del que apartarse.
 *
 * Devuelve la respuesta a retornar, o null si se puede seguir.
 */
export function bloqueoPrecioRepuesto(role: string | null | undefined): NextResponse | null {
  if (role === "ADMIN") return null
  return NextResponse.json(
    { error: "Solo un administrador puede cambiar el precio de venta de un repuesto." },
    { status: 403 }
  )
}

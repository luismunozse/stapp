import { sucursalParaLectura } from "@/lib/sucursal"

/**
 * Alcance de un turno para quien lo pide por id. Lo usan TODAS las rutas de
 * `/api/turnos/[id]` (leer, editar, borrar, notificar, prefill de orden): antes
 * solo el GET miraba la sucursal, y con el id en la mano un vendedor de otra
 * sucursal podía editar, borrar o disparar avisos al cliente de un turno ajeno.
 *
 * - "no-encontrado": el turno no existe o es de otra sucursal. Para un
 *   no-admin las dos cosas se responden igual (404), como en el listado.
 * - "sin-acceso": existe y es de su sucursal, pero es TECNICO y el turno es de
 *   otro técnico (403).
 * - null: puede seguir.
 *
 * Un ADMIN llega a cualquier turno de su organización por id, tenga lo que
 * tenga elegido en el selector de sucursal (que solo acota listados).
 */
export type TurnoFueraDeAlcance = "no-encontrado" | "sin-acceso"

export async function alcanceDeTurno(
  turno: { sucursal_id?: string | null; tecnico_id?: string | null } | null | undefined,
  actor: { role: string | null; userId: string | null; sucursalId: string | null },
): Promise<TurnoFueraDeAlcance | null> {
  if (!turno) return "no-encontrado"
  if (actor.role === "ADMIN") return null

  if (await turnoFueraDeSucursal(turno, actor)) return "no-encontrado"

  if (actor.role === "TECNICO" && turno.tecnico_id !== actor.userId) return "sin-acceso"
  return null
}

/** ¿El turno es de una sucursal que este usuario (no admin) no ve? */
export async function turnoFueraDeSucursal(
  turno: { sucursal_id?: string | null },
  actor: { role: string | null; sucursalId: string | null },
): Promise<boolean> {
  if (actor.role === "ADMIN") return false
  const lectura = await sucursalParaLectura({ role: actor.role, userSucursalId: actor.sucursalId })
  return !lectura.verTodas && !!lectura.sucursalId && turno.sucursal_id !== lectura.sucursalId
}

/**
 * Aviso de teléfono repetido al cargar o editar un cliente.
 *
 * Dos clientes pueden compartir número (una familia, una empresa con varios
 * contactos). El servidor no lo guarda de una: responde 409 con este código y
 * quién lo tiene, y solo lo acepta si el pedido vuelve con
 * `permitirTelefonoRepetido`, o sea cuando la persona ya vio el aviso.
 *
 * Sin dependencias del servidor: lo usan también el formulario y la cola sin
 * conexión. La búsqueda está en buscar-telefono-repetido.ts.
 */
export const TELEFONO_REPETIDO = "TELEFONO_REPETIDO"

const MENSAJE = "Ya existe un cliente con ese teléfono"

/** "Juan", "Juan y Ana", "Juan, Ana y 2 más". */
export function nombrarClientes(nombres: string[]): string {
  if (nombres.length <= 2) return nombres.join(" y ")
  return `${nombres[0]}, ${nombres[1]} y ${nombres.length - 2} más`
}

/** `quienes` en null: no se dice de quién es (técnico sin permiso para ver teléfonos). */
export function mensajeTelefonoRepetido(quienes: string | null): string {
  return quienes ? `${MENSAJE}: ${quienes}` : MENSAJE
}

/** La cola sin conexión guarda solo el texto del error, no el código. */
export function esAvisoTelefonoRepetido(error: string | null | undefined): boolean {
  return !!error?.startsWith(MENSAJE)
}

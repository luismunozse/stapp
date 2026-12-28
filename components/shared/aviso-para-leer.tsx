import { toast } from "sonner"

/**
 * Aviso que pide hacer algo después (stock sin descontar, garantía sin registrar):
 * queda hasta que se cierra.
 *
 * Los avisos se apilan y el último tapa a los demás. Con vencimiento, éste se iba
 * detrás de "Estado actualizado" sin que nadie llegara a leerlo.
 */
export function avisoParaLeer(...mensajes: string[]) {
  if (mensajes.length === 0) return
  if (mensajes.length === 1) {
    toast.warning(mensajes[0], { duration: Infinity })
    return
  }
  // Una entrega de lote puede traer uno por orden: van juntos, para cerrarlos de una vez.
  toast.warning("Quedó hecho, pero revisá esto:", {
    duration: Infinity,
    description: (
      <ul className="max-h-60 list-disc space-y-1 overflow-y-auto pl-4">
        {mensajes.map((mensaje, i) => (
          <li key={i}>{mensaje}</li>
        ))}
      </ul>
    ),
  })
}

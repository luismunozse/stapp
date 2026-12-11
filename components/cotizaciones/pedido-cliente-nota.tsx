"use client"

import { MessageSquareText } from "lucide-react"

/**
 * Comentario y fotos que el cliente agregó a una línea desde el catálogo
 * público ("es para el A52", foto del daño). Solo lectura: lo escribió el
 * cliente. No se muestra nada si la línea no trae ninguno de los dos.
 */
export function PedidoClienteNota({
  comentario,
  adjuntos,
}: {
  comentario?: string | null
  adjuntos?: string[] | null
}) {
  const texto = comentario?.trim()
  const fotos = (adjuntos ?? []).filter(Boolean)
  if (!texto && fotos.length === 0) return null

  return (
    <div
      className="mt-1 mb-2 rounded-md border border-dashed bg-muted/40 px-3 py-2 text-sm"
      data-testid="pedido-cliente-nota"
    >
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <MessageSquareText className="h-3.5 w-3.5" aria-hidden />
        Del cliente
      </div>
      {texto && <p className="mt-1 whitespace-pre-wrap break-words">{texto}</p>}
      {fotos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {fotos.map((url, i) => (
            <a
              key={url}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="block h-16 w-16 overflow-hidden rounded border bg-background"
              aria-label={`Ver foto ${i + 1} del cliente`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" />
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

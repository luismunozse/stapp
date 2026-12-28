"use client"

import { useRef, type ReactNode } from "react"
import { useListaAnimada } from "@/hooks/use-lista-animada"

/** Contenedor de tarjetas con altas y bajas suaves. `ids` en el orden en que se muestran. */
export function ListaAnimada({ ids, className, children }: { ids: string[]; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useListaAnimada(ref, ids)
  return <div ref={ref} className={className}>{children}</div>
}

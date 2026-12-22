"use client"

import { useState, type CSSProperties } from "react"
import { OrderStatusBadge } from "@/components/ui/badge"

const COLORES = ["#2563eb", "#16a34a", "#f59e0b", "#ef4444"]
const PAPELITOS = Array.from({ length: 10 }, (_, i) => {
  const angulo = (i / 10) * Math.PI * 2
  return {
    "--x": `${Math.round(Math.cos(angulo) * 68)}px`,
    "--y": `${Math.round(Math.sin(angulo) * 34)}px`,
    backgroundColor: COLORES[i % COLORES.length],
  } as CSSProperties
})

/**
 * Etiqueta de estado de la ficha: se anima cuando el estado cambia con la ficha
 * abierta (no al entrar) y suelta unos papelitos al entregar.
 */
export function EstadoOrdenAnimado({ estado }: { estado: string }) {
  const [visto, setVisto] = useState({ estado, cambios: 0 })
  if (visto.estado !== estado) setVisto({ estado, cambios: visto.cambios + 1 })

  const cambio = visto.cambios > 0
  return (
    <span key={visto.cambios} className="relative inline-flex">
      <span className={cambio ? "estado-cambio inline-flex" : "inline-flex"}>
        <OrderStatusBadge status={estado} showIcon />
      </span>
      {cambio && estado === "ENTREGADO" && (
        <span data-testid="festejo-entrega" aria-hidden="true" className="festejo-entrega">
          {PAPELITOS.map((style, i) => <span key={i} style={style} />)}
        </span>
      )}
    </span>
  )
}

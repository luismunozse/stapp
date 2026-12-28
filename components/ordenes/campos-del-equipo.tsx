"use client"

import { useTiposDispositivo } from "@/hooks/use-tipos-dispositivo"
import { useTipoDispositivoConfig } from "@/hooks/use-tipo-dispositivo-config"

/**
 * Los datos propios del tipo de equipo ("Tipo de PC: Notebook"), con el nombre
 * que tienen en el formulario. Un campo que ya no está en la configuración se
 * muestra con su clave, igual que en el PDF: se pierde el nombre, no el dato.
 */
export function CamposDelEquipo({ tipo, valores }: { tipo: string; valores: Record<string, unknown> }) {
  // Con los inactivos: la orden puede ser de un tipo que el taller ya no recibe.
  const { tipos } = useTiposDispositivo({ soloActivos: false })
  const { camposExtra } = useTipoDispositivoConfig(tipos, tipo)

  return (
    <div className="flex flex-wrap gap-1.5 text-xs mt-1">
      {Object.entries(valores).map(([clave, valor]) => (
        <span key={clave} className="px-2 py-0.5 bg-muted rounded-full">
          {camposExtra.find((c) => c.key === clave)?.label ?? clave}: {String(valor)}
        </span>
      ))}
    </div>
  )
}

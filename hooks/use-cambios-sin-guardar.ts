"use client"

import { useEffect, useId, useRef } from "react"
import { marcarCambios } from "@/lib/cambios-sin-guardar"

/** Mientras `hayCambios` sea true, salir de la pantalla pregunta antes (ver GuardiaDeCambios). */
export function useCambiosSinGuardar(hayCambios: boolean) {
  const nombre = useId()
  const id = useRef<symbol | null>(null)

  useEffect(() => {
    const clave = (id.current ??= Symbol(nombre))
    marcarCambios(clave, hayCambios)
    return () => marcarCambios(clave, false)
  }, [hayCambios, nombre])
}

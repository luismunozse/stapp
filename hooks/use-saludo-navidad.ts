"use client"

import { useCallback, useMemo, useState, useSyncExternalStore } from "react"
import { finSaludoNavidad } from "@/lib/navidad"

const CLAVE = "stapp-saludo-navidad-2026"
const EVENTO = "stapp:saludo-navidad-leido"
// setTimeout con más de 2^31 ms dispara enseguida.
const ESPERA_MAXIMA = 2 ** 31 - 1

// Por si el navegador no deja guardar: al menos no insiste en esta visita.
const leidosEnMemoria = new Set<string>()

function estaLeido(clave: string): boolean {
  if (leidosEnMemoria.has(clave)) return true
  try {
    return localStorage.getItem(clave) !== null
  } catch {
    return false
  }
}

function suscribirLeido(avisar: () => void) {
  window.addEventListener(EVENTO, avisar)
  window.addEventListener("storage", avisar)
  return () => {
    window.removeEventListener(EVENTO, avisar)
    window.removeEventListener("storage", avisar)
  }
}

/**
 * Saludo de Navidad de la barra. Nunca se abre solo: `pendiente` solo sirve
 * para que el ícono llame la atención hasta que la persona lo abre una vez.
 */
export function useSaludoNavidad(zonaHoraria?: string | null, usuarioId?: string) {
  const fin = useMemo(() => finSaludoNavidad(zonaHoraria), [zonaHoraria])
  const [abierto, setAbierto] = useState(false)

  const suscribirFin = useCallback(
    (avisar: () => void) => {
      const falta = fin - Date.now()
      if (falta <= 0) return () => {}
      const reloj = setTimeout(avisar, Math.min(falta, ESPERA_MAXIMA))
      // Con la compu suspendida el reloj se atrasa: se revisa al volver.
      document.addEventListener("visibilitychange", avisar)
      return () => {
        clearTimeout(reloj)
        document.removeEventListener("visibilitychange", avisar)
      }
    },
    [fin]
  )
  const vigente = useSyncExternalStore(suscribirFin, () => Date.now() < fin, () => false)

  const clave = `${CLAVE}:${usuarioId ?? ""}`
  const leido = useSyncExternalStore(suscribirLeido, () => estaLeido(clave), () => true)

  const abrir = useCallback(() => {
    leidosEnMemoria.add(clave)
    try {
      localStorage.setItem(clave, "1")
    } catch {
      /* sin almacenamiento */
    }
    window.dispatchEvent(new Event(EVENTO))
    setAbierto(true)
  }, [clave])

  return { vigente, pendiente: vigente && !!usuarioId && !leido, abierto, setAbierto, abrir }
}

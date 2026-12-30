"use client"

import { useCallback, useMemo, useState, useSyncExternalStore } from "react"
import { ventanaSaludoAnioNuevo } from "@/lib/anio-nuevo"

const CLAVE = "stapp-saludo-anio-nuevo-2027"
const EVENTO = "stapp:saludo-anio-nuevo-leido"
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
 * Saludo de Año Nuevo de la barra. Nunca se abre solo: `pendiente` solo sirve
 * para que el ícono llame la atención hasta que la persona lo abre una vez.
 */
export function useSaludoAnioNuevo(zonaHoraria?: string | null, usuarioId?: string) {
  const { inicio, fin } = useMemo(() => ventanaSaludoAnioNuevo(zonaHoraria), [zonaHoraria])
  const [abierto, setAbierto] = useState(false)

  const suscribirVentana = useCallback(
    (avisar: () => void) => {
      let reloj: ReturnType<typeof setTimeout> | undefined
      // Se reprograma en cada borde: la pantalla puede quedar abierta desde
      // antes de que empiece hasta después de que termine.
      const programar = () => {
        const ahora = Date.now()
        const borde = ahora < inicio ? inicio : fin
        if (borde <= ahora) return
        reloj = setTimeout(revisar, Math.min(borde - ahora, ESPERA_MAXIMA))
      }
      // Con la compu suspendida el reloj se atrasa: también se revisa al volver.
      const revisar = () => {
        clearTimeout(reloj)
        avisar()
        programar()
      }
      programar()
      document.addEventListener("visibilitychange", revisar)
      return () => {
        clearTimeout(reloj)
        document.removeEventListener("visibilitychange", revisar)
      }
    },
    [inicio, fin]
  )
  const vigente = useSyncExternalStore(
    suscribirVentana,
    () => {
      const ahora = Date.now()
      return ahora >= inicio && ahora < fin
    },
    () => false
  )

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

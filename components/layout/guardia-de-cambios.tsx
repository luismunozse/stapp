"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useModal } from "@/contexts/modal-context"
import {
  confirmarSalida,
  hayCambiosSinGuardar,
  lugarConCambios,
  posicionEnHistorial,
  registrarPregunta,
} from "@/lib/cambios-sin-guardar"

/**
 * Pregunta antes de salir de una pantalla con cambios sin guardar: enlaces del menú, Atrás y
 * cerrar la ventana. Next no trae un bloqueo global (solo `onNavigate` por enlace), así que se
 * escucha en `window` en fase de captura, antes que los enlaces y el router.
 */
export function GuardiaDeCambios() {
  const { confirm } = useModal()
  const router = useRouter()

  useEffect(() => {
    registrarPregunta(() =>
      confirm({
        title: "Tenés cambios sin guardar",
        description: "Si salís ahora, se pierde lo que cambiaste en esta pantalla.",
        confirmText: "Salir sin guardar",
        cancelText: "Seguir editando",
        variant: "warning",
      })
    )
    return () => registrarPregunta(null)
  }, [confirm])

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!hayCambiosSinGuardar()) return
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const enlace = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null
      if (!enlace || enlace.hasAttribute("download") || (enlace.target && enlace.target !== "_self")) return
      const destino = new URL(enlace.href, window.location.href)
      // Fuera del sitio decide `beforeunload`; en la misma pantalla (pestañas, anclas) no se pierde nada.
      if (destino.origin !== window.location.origin || destino.pathname === window.location.pathname) return
      if (destino.pathname.startsWith("/api/")) return // descarga

      // Alcanza con cancelar el evento: el Link de Next no navega si ya viene cancelado, y el resto
      // de los manejadores (cerrar el menú del celular) corre igual.
      e.preventDefault()
      if (enlace.closest('[role="menu"]')) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
      }
      void confirmarSalida().then((sigue) => {
        if (sigue) router.push(`${destino.pathname}${destino.search}${destino.hash}`)
      })
    }

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hayCambiosSinGuardar()) e.preventDefault()
    }

    // Atrás/Adelante no se puede cancelar: se deshace el movimiento sin que el router se entere,
    // se pregunta y, si acepta, se repite.
    let deshaciendo: number | null = null
    const onPopState = (e: PopStateEvent) => {
      if (deshaciendo !== null) {
        const paso = deshaciendo
        deshaciendo = null
        e.stopImmediatePropagation()
        void confirmarSalida().then((sigue) => {
          if (sigue) window.history.go(-paso)
        })
        return
      }
      const lugar = lugarConCambios()
      if (!lugar || window.location.pathname === lugar.ruta) return
      e.stopImmediatePropagation()
      const actual = posicionEnHistorial()
      // Sin la posición se supone que fue Atrás, que es lo habitual.
      const paso =
        lugar.indice !== undefined && actual !== undefined && lugar.indice !== actual ? lugar.indice - actual : 1
      deshaciendo = paso
      window.history.go(paso)
    }
    window.addEventListener("click", onClick, true)
    window.addEventListener("beforeunload", onBeforeUnload)
    window.addEventListener("popstate", onPopState, true)
    return () => {
      window.removeEventListener("click", onClick, true)
      window.removeEventListener("beforeunload", onBeforeUnload)
      window.removeEventListener("popstate", onPopState, true)
    }
  }, [router])

  return null
}

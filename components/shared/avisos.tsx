"use client"

import { useSyncExternalStore, type ComponentProps } from "react"
import { Toaster } from "sonner"
import { TildeAnimado } from "@/components/ui/tilde-animado"

// El tema es la clase `dark` en <html> (ThemeToggle): no hay contexto que leer.
function suscribir(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}

/** Avisos emergentes, con el tema del panel y el tilde de STApp. */
export function Avisos(props: Pick<ComponentProps<typeof Toaster>, "closeButton">) {
  const oscuro = useSyncExternalStore(
    suscribir,
    () => document.documentElement.classList.contains("dark"),
    () => false,
  )
  return (
    <Toaster
      theme={oscuro ? "dark" : "light"}
      position="top-right"
      richColors
      icons={{ success: <TildeAnimado conCirculo /> }}
      {...props}
    />
  )
}

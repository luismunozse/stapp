import * as React from "react"

/**
 * El control que abrió la ventana. Si se eligió desde un menú, la opción ya no
 * va a existir al cerrar: se vuelve al botón que abrió ese menú.
 */
function quienAbrio(activo: Element | null): HTMLElement | null {
  if (!(activo instanceof HTMLElement) || activo === document.body) return null
  const menu = activo.closest<HTMLElement>("[data-radix-popper-content-wrapper] > *")
  if (!menu) return activo
  const boton =
    document.getElementById(menu.getAttribute("aria-labelledby") ?? "") ??
    (menu.id ? document.querySelector(`[aria-controls="${menu.id}"]`) : null)
  // Un submenú vuelve al botón del menú de afuera.
  return boton && !menu.contains(boton) ? quienAbrio(boton) : null
}

/**
 * Al cerrar la ventana, el foco vuelve a lo que la abrió. Radix solo lo hace
 * con `<DialogTrigger>`; las que se abren con `open` lo dejaban al principio de
 * la página, y con teclado o lector de pantalla había que recorrerla de nuevo.
 *
 * Quien necesite otro destino hace `preventDefault()` en su `onCloseAutoFocus`.
 */
export function useVolverElFoco({
  onOpenAutoFocus,
  onCloseAutoFocus,
}: {
  onOpenAutoFocus?: (e: Event) => void
  onCloseAutoFocus?: (e: Event) => void
}) {
  const previo = React.useRef<HTMLElement | null>(null)
  return {
    onOpenAutoFocus: (e: Event) => {
      previo.current = quienAbrio(document.activeElement)
      onOpenAutoFocus?.(e)
    },
    onCloseAutoFocus: (e: Event) => {
      onCloseAutoFocus?.(e)
      if (e.defaultPrevented) return
      // Si el foco ya está en otro lado (otra ventana, un campo que se tocó), no se lo saca.
      const suelto = !document.activeElement || document.activeElement === document.body
      if (!suelto || !previo.current?.isConnected) return
      e.preventDefault()
      previo.current.focus({ preventScroll: true })
    },
  }
}

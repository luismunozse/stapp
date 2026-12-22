"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { useNavidad } from "@/hooks/use-navidad"

const FESTIVO = "/favicon-navidad.svg"

/**
 * Ícono de la pestaña con gorro durante la temporada. No toca el manifest ni el
 * apple-touch-icon: esos quedan guardados en el dispositivo y el gorro podría
 * no irse. El catálogo público es del taller, así que tampoco se decora.
 */
export function FaviconNavidad() {
  const navidad = useNavidad()
  const enCatalogo = usePathname()?.startsWith("/catalogo/") ?? false
  const activo = navidad && !enCatalogo

  useEffect(() => {
    if (!activo) return
    const originales = new Map<HTMLLinkElement, string>()
    const aplicar = () => {
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"][href^="/favicon.svg"]').forEach((link) => {
        originales.set(link, link.getAttribute("href")!)
        link.setAttribute("href", FESTIVO)
      })
    }
    aplicar()
    // Next puede volver a insertar los íconos al navegar.
    const observador = new MutationObserver(aplicar)
    observador.observe(document.head, { childList: true })
    return () => {
      observador.disconnect()
      originales.forEach((href, link) => link.setAttribute("href", href))
    }
  }, [activo])

  return null
}

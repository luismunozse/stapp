"use client"

import { useLayoutEffect } from "react"

/**
 * El catálogo es siempre claro, pero los diálogos y menús se dibujan en el
 * `body`, fuera de `.catalogo-storefront`, y ahí seguían en oscuro. Mientras el
 * catálogo está abierto se saca la clase `dark` del `<html>`.
 */
export function TemaClaro() {
  useLayoutEffect(() => {
    const raiz = document.documentElement
    if (!raiz.classList.contains("dark")) return
    raiz.classList.remove("dark")
    return () => raiz.classList.add("dark")
  }, [])
  return null
}

"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { isNativePlatform } from "@/lib/capacitor"
import { esNavidad } from "@/lib/navidad"
import { NieveNavidad } from "./navidad"
import { STAppLogo } from "./stapp-logo"

// Tiene que coincidir con navidad-apertura en app/globals.css.
const DURACION_MS = 2400
const PAUSA_MS = 10 * 60 * 1000
const CLAVE = "stapp-apertura-navidad"
// /app-entry redirige enseguida al taller y cortaría la animación; el catálogo
// es del taller.
const RUTAS_SIN_APERTURA = ["/app-entry", "/catalogo/"]

const coincide = (consulta: string) => window.matchMedia(consulta).matches

function esAppInstalada(): boolean {
  return (
    isNativePlatform() ||
    coincide("(display-mode: standalone)") ||
    coincide("(display-mode: minimal-ui)") ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function calcular(): boolean {
  try {
    if (!esNavidad(new Date()) || !esAppInstalada()) return false
    if (coincide("(prefers-reduced-motion: reduce)")) return false
    if (RUTAS_SIN_APERTURA.some((ruta) => location.pathname.startsWith(ruta))) return false
    // Una vez por apertura; la pausa evita repetirla en ventanas nuevas o si el
    // celular cierra la app en segundo plano a cada rato.
    if (sessionStorage.getItem(CLAVE)) return false
    return Date.now() - Number(localStorage.getItem(CLAVE) ?? 0) > PAUSA_MS
  } catch {
    return false
  }
}

// Se decide una sola vez por carga de página.
let decision: boolean | undefined
const debeMostrar = () => (decision ??= calcular())
const sinSuscripcion = () => () => {}

/** Saludo de Navidad al abrir la app instalada. Un toque lo cierra. */
export function AperturaNavidad() {
  const mostrar = useSyncExternalStore(sinSuscripcion, debeMostrar, () => false)
  const [cerrada, setCerrada] = useState(false)
  const visible = mostrar && !cerrada

  useEffect(() => {
    if (!visible) return
    try {
      sessionStorage.setItem(CLAVE, "1")
      localStorage.setItem(CLAVE, String(Date.now()))
    } catch {
      /* sin almacenamiento */
    }
    const fin = setTimeout(() => {
      decision = false
      setCerrada(true)
    }, DURACION_MS)
    return () => clearTimeout(fin)
  }, [visible])

  if (!visible) return null
  return (
    <div
      aria-hidden="true"
      className="navidad-apertura fixed inset-0 z-[200] flex items-center justify-center bg-background"
      onPointerDown={() => {
        decision = false
        setCerrada(true)
      }}
    >
      <NieveNavidad />
      <div className="navidad-apertura-logo relative flex flex-col items-center gap-6">
        <STAppLogo size="xl" showText={false} className="scale-[2]" />
        <p className="mt-8 text-2xl font-bold tracking-tight text-foreground">¡Felices fiestas!</p>
      </div>
    </div>
  )
}

"use client"

import { useState, useEffect } from "react"
import Image from "next/image"
import { cn } from "@/lib/utils"
import { STAppLogo } from "./stapp-logo"

interface BusinessLogoProps {
  className?: string
  textClassName?: string
  imageClassName?: string
  size?: "sm" | "md" | "lg" | "xl"
  showText?: boolean
  /** Id del taller con sesión: recuerda su logo para no parpadear al cambiar de pantalla. */
  recordarPara?: string
}

interface LogoData {
  hasLogo: boolean
  logoUrl?: string
  nombreEmpresa: string
}

const LOGO_STAPP: LogoData = { hasLogo: false, nombreEmpresa: "STApp" }

// El encabezado del celular se vuelve a montar al cambiar de pantalla. Se muestra
// lo último que se supo del taller y se consulta de nuevo por detrás.
let recordado: { taller: string; logo: LogoData } | null = null

const sizeMap = {
  sm: { width: 32, height: 32, text: "text-lg" },
  md: { width: 48, height: 48, text: "text-xl" },
  lg: { width: 64, height: 64, text: "text-2xl" },
  xl: { width: 180, height: 60, text: "text-3xl" },
}

export function BusinessLogo({
  className,
  textClassName,
  imageClassName,
  size = "md",
  showText = true,
  recordarPara,
}: BusinessLogoProps) {
  const [consultado, setConsultado] = useState<LogoData | null>(null)
  const [fallo, setFallo] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/logo", { signal: controller.signal })
      .then(res => { if (res.ok === false) throw new Error("logo"); return res.json() })
      .then((data: LogoData) => setConsultado(data))
      .catch(() => { if (!controller.signal.aborted) setFallo(true) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (recordarPara && consultado) recordado = { taller: recordarPara, logo: consultado }
  }, [recordarPara, consultado])

  const delTaller = recordarPara && recordado?.taller === recordarPara ? recordado.logo : null
  const logoData = consultado ?? delTaller ?? (fallo ? LOGO_STAPP : null)

  const { width, height, text } = sizeMap[size]

  if (!logoData) {
    return (
      <div className={cn("flex items-center gap-2", className)}>
        <div
          className="animate-pulse bg-muted rounded"
          style={{ width, height }}
        />
        {showText && (
          <div className="animate-pulse bg-muted rounded h-6 w-32" />
        )}
      </div>
    )
  }

  // Si hay logo de organización, mostrarlo
  if (logoData.hasLogo && logoData.logoUrl) {
    return (
      <div className={cn("flex items-center gap-2 min-w-0", className)}>
        <Image
          src={logoData.logoUrl}
          alt={logoData.nombreEmpresa}
          width={width}
          height={height}
          className={cn("object-contain shrink-0", imageClassName)}
          unoptimized
        />
        {showText && (
          <span className={cn("font-bold min-w-0 truncate", text, textClassName)}>
            {logoData.nombreEmpresa}
          </span>
        )}
      </div>
    )
  }

  // Fallback: mostrar logo de STApp
  const logoSize = size === "xl" ? "xl" : size === "lg" ? "lg" : size === "md" ? "md" : "sm"
  return (
    <div className={cn("flex items-center justify-center", className)}>
      <STAppLogo size={logoSize} showText={showText} />
    </div>
  )
}

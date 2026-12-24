"use client"

import { useCallback, useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { toast } from "sonner"
import { Store, Check, ChevronsUpDown, RotateCw } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { confirmarSalida } from "@/lib/cambios-sin-guardar"
import { MENSAJE_SIN_CONEXION, leerApi } from "@/lib/pedir-api"

interface Sucursal {
  id: string
  nombre: string
  principal: boolean
}

const TODAS = "todas"

/**
 * `compact` is the pill in the desktop top-right bar; `block` is the full-width
 * row in the mobile drawer, where there is room for the whole branch name and
 * the tap target has to reach 44px.
 */
type SucursalSwitcherVariant = "compact" | "block"

export function SucursalSwitcher({
  variant = "compact",
}: {
  variant?: SucursalSwitcherVariant
}) {
  const { data: session } = useSession()
  const isAdmin = session?.user?.role === "ADMIN"

  const [sucursales, setSucursales] = useState<Sucursal[]>([])
  const [activa, setActiva] = useState<string>(TODAS)
  const [saving, setSaving] = useState(false)
  const [errorCarga, setErrorCarga] = useState(false)

  const leerSucursales = useCallback(async () => {
    try {
      const d = await leerApi("/api/sucursales")
      setSucursales(d.data || [])
      setErrorCarga(false)
    } catch {
      setErrorCarga(true)
    }
  }, [])

  useEffect(() => {
    if (!isAdmin) return
    void leerSucursales()
    // La cookie es httpOnly (no legible en client). Espejamos la selección en
    // localStorage solo para reflejarla en la UI; el server lee la cookie real.
    const mirror =
      typeof window !== "undefined" ? window.localStorage.getItem("sucursal-activa-ui") : null
    if (mirror) setActiva(mirror)
  }, [isAdmin, leerSucursales])

  const isBlock = variant === "block"
  const claseBoton = isBlock
    ? "touch-target mt-3 inline-flex w-full items-center gap-2 rounded-lg border border-border/60 bg-background px-3 py-2.5 text-sm font-medium hover:bg-accent disabled:opacity-50"
    : "inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background px-2.5 py-1 text-xs font-medium hover:bg-accent disabled:opacity-50"

  if (!isAdmin) return null
  // Sin la lista no se sabe en qué sucursal está parado: esconder el selector parecería que hay una sola.
  if (errorCarga && sucursales.length === 0) {
    return (
      <button
        type="button"
        className={claseBoton}
        aria-label="No pudimos cargar las sucursales. Reintentar"
        onClick={() => void leerSucursales()}
      >
        <RotateCw className={`text-muted-foreground ${isBlock ? "h-4 w-4 flex-shrink-0" : "h-3.5 w-3.5"}`} />
        {isBlock ? "No pudimos cargar las sucursales. Reintentar" : "Reintentar sucursales"}
      </button>
    )
  }
  // Sin multi-sucursal (solo la principal), no mostramos el switcher.
  if (sucursales.length <= 1) return null

  const seleccionar = async (id: string) => {
    // Cambiar de sucursal recarga la pantalla.
    if (!(await confirmarSalida())) return
    setSaving(true)
    try {
      const res = await fetch("/api/sucursales/set-activa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sucursalId: id }),
      })
      if (!res.ok) {
        toast.error("No se pudo cambiar de sucursal", { description: "Seguís trabajando en la misma de antes." })
      } else {
        setActiva(id)
        if (typeof window !== "undefined") {
          window.localStorage.setItem("sucursal-activa-ui", id)
          // Acá hubo una limpieza del caché del service worker, esperando su
          // confirmación antes de recargar. Ya no hace falta: CACHEABLE_API_ROUTES
          // quedó vacía, así que no hay respuesta de API guardada —mucho menos
          // una escopeada por sucursal— y esperar al worker le costaba al
          // operador hasta 1500 ms en cada cambio, en un equipo lento, para no
          // borrar nada. Si alguna vez vuelve a entrar una ruta escopeada por
          // sucursal a esa lista hay que volver a limpiar acá; está anotado
          // arriba de la constante, en public/sw.js.
          //
          // Recarga completa: el scope de sucursal afecta datos que se cargan
          // client-side (fetch en useEffect), que router.refresh() no re-dispara.
          // Un reload garantiza que todo se re-fetchee con la nueva sucursal.
          window.location.reload()
        }
      }
    } catch {
      toast.error("No se pudo cambiar de sucursal", { description: MENSAJE_SIN_CONEXION })
    } finally {
      setSaving(false)
    }
  }

  const label =
    activa === TODAS
      ? "Todas las sucursales"
      : sucursales.find((s) => s.id === activa)?.nombre ?? "Sucursal"

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={saving}
          className={claseBoton}
        >
          <Store
            className={`text-muted-foreground ${isBlock ? "h-4 w-4 flex-shrink-0" : "h-3.5 w-3.5"}`}
          />
          <span className={isBlock ? "flex-1 truncate text-left" : "max-w-[110px] truncate"}>
            {label}
          </span>
          <ChevronsUpDown
            className={`text-muted-foreground ${isBlock ? "h-4 w-4 flex-shrink-0" : "h-3 w-3"}`}
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={isBlock ? "start" : "end"} className="w-56">
        <div className="px-3 py-2">
          <p className="text-xs font-medium text-muted-foreground">Sucursal activa</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="cursor-pointer" onClick={() => seleccionar(TODAS)}>
          <Check className={`mr-2 h-4 w-4 ${activa === TODAS ? "opacity-100" : "opacity-0"}`} />
          Todas las sucursales
        </DropdownMenuItem>
        {sucursales.map((s) => (
          <DropdownMenuItem key={s.id} className="cursor-pointer" onClick={() => seleccionar(s.id)}>
            <Check className={`mr-2 h-4 w-4 ${activa === s.id ? "opacity-100" : "opacity-0"}`} />
            <span className="truncate">{s.nombre}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

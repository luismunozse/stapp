"use client"

import { useState, type ComponentType } from "react"
import { MoreHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover } from "@/components/ui/popover"
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export type IdAccionPresupuesto =
  | "whatsapp"
  | "email"
  | "link"
  | "pdf"
  | "editar"
  | "recotizar"
  | "revisar"
  | "aprobar"
  | "venta"
  | "orden"
  | "turno"
  | "vincular"
  | "duplicar"
  | "plantilla"
  | "rechazar"
  | "eliminar"

export interface AccionPresupuesto {
  id: IdAccionPresupuesto
  label: string
  icono: ComponentType<{ className?: string }>
  onClick: () => void
  /** En curso: se queda en su lugar, sin poder tocarla de nuevo. */
  disabled?: boolean
  /** No se puede hacer (el cliente no tiene email): nunca es la principal. */
  imposible?: boolean
}

/**
 * Qué conviene hacer con el presupuesto según su estado: la primera disponible es la acción
 * principal y la segunda, la secundaria. Todo lo demás va al menú.
 */
const PASOS: Record<string, IdAccionPresupuesto[]> = {
  BORRADOR: ["whatsapp", "email", "editar", "pdf"],
  ENVIADA: ["venta", "aprobar", "orden", "whatsapp", "editar", "pdf"],
  ACEPTADA: ["venta", "orden", "pdf", "editar", "duplicar"],
  RECHAZADA: ["pdf", "duplicar"],
}

const DESTRUCTIVAS: ReadonlySet<IdAccionPresupuesto> = new Set<IdAccionPresupuesto>(["rechazar", "eliminar"])

export function repartirAcciones(estado: string, acciones: AccionPresupuesto[], tieneTelefono: boolean) {
  const disponible = (id: IdAccionPresupuesto) => acciones.find((a) => a.id === id && !a.imposible)
  let pasos = PASOS[estado] ?? PASOS.BORRADOR
  if (pasos === PASOS.BORRADOR) {
    // Un solo canal de envío a la vista: el que el cliente tiene cargado.
    const canales: IdAccionPresupuesto[] = tieneTelefono ? ["whatsapp", "email"] : ["email", "whatsapp"]
    pasos = [...canales.filter(disponible).slice(0, 1), "editar", "pdf"]
  }
  const [principal, secundaria] = pasos.map(disponible).filter((a): a is AccionPresupuesto => !!a)
  return { principal, secundaria }
}

interface AccionesPresupuestoProps {
  estado: string
  /** Para que el menú de cada fila tenga nombre propio. */
  numero: string
  acciones: AccionPresupuesto[]
  tieneTelefono: boolean
  /** Celular y tabla: solo la principal a la vista; la secundaria va al menú. */
  compacto?: boolean
  className?: string
}

const TACTIL = "[@media(pointer:coarse)]:min-h-11"

export function AccionesPresupuesto({ estado, numero, acciones, tieneTelefono, compacto = false, className }: AccionesPresupuestoProps) {
  const [abierto, setAbierto] = useState(false)
  const { principal, secundaria } = repartirAcciones(estado, acciones, tieneTelefono)
  const aLaVista = [principal, compacto ? undefined : secundaria]
  const enMenu = acciones.filter((a) => !aLaVista.includes(a))
  const comunes = enMenu.filter((a) => !DESTRUCTIVAS.has(a.id))
  const destructivas = enMenu.filter((a) => DESTRUCTIVAS.has(a.id))

  const item = (a: AccionPresupuesto) => (
    <DropdownMenuItem
      key={a.id}
      type="button"
      disabled={a.disabled || a.imposible}
      className={cn("gap-2", TACTIL, DESTRUCTIVAS.has(a.id) && "text-destructive-text")}
      onClick={() => {
        setAbierto(false)
        a.onClick()
      }}
    >
      <a.icono className="h-4 w-4 shrink-0" />
      {a.label}
    </DropdownMenuItem>
  )

  return (
    <div className={cn("flex items-center gap-2", className)}>
      {principal && (
        <Button
          size="sm"
          // Ver el PDF no es un paso pendiente: no compite con los presupuestos que esperan algo.
          variant={principal.id === "pdf" || compacto ? "outline" : "default"}
          className={cn("whitespace-nowrap", TACTIL)}
          onClick={principal.onClick}
          disabled={principal.disabled}
        >
          <principal.icono className={cn("mr-2 h-4 w-4 shrink-0", !compacto && "max-sm:hidden")} />
          {principal.label}
        </Button>
      )}
      {!compacto && secundaria && (
        <Button size="sm" variant="outline" className={cn("whitespace-nowrap", TACTIL)} onClick={secundaria.onClick} disabled={secundaria.disabled}>
          <secundaria.icono className="mr-2 h-4 w-4 shrink-0 max-sm:hidden" />
          {secundaria.label}
        </Button>
      )}
      {enMenu.length > 0 && (
        <Popover open={abierto} onOpenChange={setAbierto}>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Más acciones de ${numero}`}
              title="Más acciones"
              className={cn("w-9 shrink-0 px-0 text-muted-foreground", TACTIL, "[@media(pointer:coarse)]:min-w-11")}
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[min(24rem,var(--radix-popover-content-available-height))] overflow-y-auto">
            {comunes.map(item)}
            {comunes.length > 0 && destructivas.length > 0 && <DropdownMenuSeparator />}
            {destructivas.map(item)}
          </DropdownMenuContent>
        </Popover>
      )}
    </div>
  )
}

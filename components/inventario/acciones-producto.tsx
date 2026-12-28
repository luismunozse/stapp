"use client"

import type { ComponentType } from "react"
import {
  AlertCircle,
  ArrowLeftRight,
  Boxes,
  Calendar,
  Hash,
  History,
  Images,
  MoreHorizontal,
  ScrollText,
  Tag,
  Trash2,
  TrendingUp,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export type AccionProducto =
  | "analisis"
  | "movimientos"
  | "historial"
  | "galeria"
  | "lotes"
  | "series"
  | "kit"
  | "transferir"
  | "merma"
  | "etiqueta"

interface ProductoConAcciones {
  nombre: string
  deletedAt?: string | null
  trackeaLotes?: boolean | null
  trackeaSeries?: boolean | null
  esKit?: boolean | null
}

interface AccionesProductoProps {
  item: ProductoConAcciones
  onAccion: (accion: AccionProducto) => void
  /** Suma "Eliminar" al menú, para las vistas que no tienen el botón aparte. */
  onEliminar?: () => void
  className?: string
}

const ACCIONES: Array<{
  accion: AccionProducto
  texto: string
  icono: ComponentType<{ className?: string }>
  /** Un producto archivado solo se consulta: no mueve stock ni se edita. */
  mostrar?: (item: ProductoConAcciones) => boolean
}> = [
  { accion: "analisis", texto: "Análisis", icono: TrendingUp },
  { accion: "movimientos", texto: "Movimientos", icono: History },
  { accion: "historial", texto: "Historial de cambios", icono: ScrollText },
  { accion: "galeria", texto: "Galería", icono: Images, mostrar: (i) => !i.deletedAt },
  { accion: "lotes", texto: "Lotes / Vencimientos", icono: Calendar, mostrar: (i) => !i.deletedAt && !!i.trackeaLotes },
  { accion: "series", texto: "Números de serie", icono: Hash, mostrar: (i) => !i.deletedAt && !!i.trackeaSeries },
  { accion: "kit", texto: "Componentes del kit", icono: Boxes, mostrar: (i) => !i.deletedAt && !!i.esKit },
  { accion: "transferir", texto: "Transferir stock", icono: ArrowLeftRight, mostrar: (i) => !i.deletedAt },
  { accion: "merma", texto: "Merma / Ajuste", icono: AlertCircle, mostrar: (i) => !i.deletedAt },
  { accion: "etiqueta", texto: "Imprimir etiqueta", icono: Tag, mostrar: (i) => !i.deletedAt },
]

/** Menú "Más acciones" de un producto: el mismo en la tabla, la cuadrícula y las tarjetas del celular. */
export function AccionesProducto({ item, onAccion, onEliminar, className }: AccionesProductoProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={className ?? "text-muted-foreground"}
          title="Más acciones"
          aria-label={`Más acciones de ${item.nombre}`}
          onClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        {ACCIONES.filter((a) => a.mostrar?.(item) ?? true).map(({ accion, texto, icono: Icono }) => (
          <DropdownMenuItem key={accion} onClick={() => onAccion(accion)}>
            <Icono className="h-4 w-4 mr-2" />
            {texto}
          </DropdownMenuItem>
        ))}
        {onEliminar && (
          <DropdownMenuItem className="text-destructive-text focus:text-destructive-text" onClick={onEliminar}>
            <Trash2 className="h-4 w-4 mr-2" />
            Eliminar
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

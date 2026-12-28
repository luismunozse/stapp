"use client"

import { useState } from "react"
import Link from "next/link"
import {
  BarChart3,
  Boxes,
  Calendar,
  ChevronDown,
  ClipboardCheck,
  FileSpreadsheet,
  Gauge,
  Hash,
  LayoutGrid,
  LayoutList,
  ListPlus,
  MoreHorizontal,
  Percent,
  Sparkles,
  Trash2,
  Upload,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ExportButton } from "@/components/export/export-button"

const HERRAMIENTAS = [
  { href: "/inventario/conteos", icon: ClipboardCheck, label: "Conteos", detalle: "Contar el stock físico y ajustar diferencias" },
  { href: "/inventario/reposicion", icon: Sparkles, label: "Reposición", detalle: "Qué comprar según stock y consumo" },
  { href: "/inventario/analisis-abc", icon: BarChart3, label: "Análisis ABC", detalle: "Qué productos mueven más plata" },
  { href: "/inventario/lotes", icon: Calendar, label: "Lotes", detalle: "Vencimientos por lote" },
  { href: "/inventario/series", icon: Hash, label: "Series", detalle: "Unidades con número de serie" },
  { href: "/inventario/kits", icon: Boxes, label: "Kits", detalle: "Productos armados con otros" },
] as const

interface MenuInventarioProps {
  /** Importar y ajustar en masa: solo para quien administra el inventario. */
  allowImport: boolean
  filtrosExport: Record<string, string>
  viewMode: "grid" | "list"
  onCambiarVista: () => void
  onAnalisis?: () => void
  onCargaEnLista: () => void
  onImportar: () => void
  onStockMinimo: () => void
  onAjustarPrecios: () => void
  onVaciar: () => void
}

/** Todo lo que no es buscar ni crear un ítem, en un solo menú para celular y escritorio. */
export function MenuInventario({
  allowImport,
  filtrosExport,
  viewMode,
  onCambiarVista,
  onAnalisis,
  onCargaEnLista,
  onImportar,
  onStockMinimo,
  onAjustarPrecios,
  onVaciar,
}: MenuInventarioProps) {
  const [abierto, setAbierto] = useState(false)
  const cerrar = () => setAbierto(false)
  const elegir = (accion: () => void) => () => {
    cerrar()
    accion()
  }

  return (
    <Popover open={abierto} onOpenChange={setAbierto}>
      <PopoverTrigger asChild>
        <Button variant="outline" aria-label="Más opciones" data-touch-icon="" className="shrink-0 gap-2 max-sm:w-10 max-sm:px-0">
          <MoreHorizontal className="h-4 w-4" />
          <span className="max-sm:hidden">Más</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60 max-sm:hidden" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={16}
        className="max-h-[var(--radix-popover-content-available-height)] w-72 overflow-y-auto overscroll-contain p-1"
      >
        <Grupo titulo="Cargar y actualizar">
          <Opcion icon={ListPlus} label="Carga en lista" detalle="Varios ítems a la vez" onClick={elegir(onCargaEnLista)} />
          {allowImport && (
            <>
              <Opcion icon={Upload} label="Importar productos" detalle="Crear desde CSV o Excel" onClick={elegir(onImportar)} />
              <Opcion
                icon={FileSpreadsheet}
                label="Actualizar precios y stock"
                detalle="Desde Excel, para productos existentes"
                href="/inventario/importar-precios"
                onClick={cerrar}
              />
              <Opcion icon={Percent} label="Ajustar precios" detalle="Porcentaje y redondeo a los ítems filtrados" onClick={elegir(onAjustarPrecios)} />
              <Opcion icon={Gauge} label="Stock mínimo sugerido" detalle="Mínimos según lo que se consume" onClick={elegir(onStockMinimo)} />
            </>
          )}
        </Grupo>
        <Grupo titulo="Herramientas">
          {onAnalisis && <Opcion icon={BarChart3} label="Análisis" detalle="Resumen del inventario" onClick={elegir(onAnalisis)} />}
          {HERRAMIENTAS.map(({ href, icon, label, detalle }) => (
            <Opcion key={href} icon={icon} label={label} detalle={detalle} href={href} onClick={cerrar} />
          ))}
        </Grupo>
        <div className="mt-1 border-t pt-1">
          {/* No cierra el menú: el formato se elige en un submenú y ahí mismo avisa si falló. */}
          <ExportButton
            entity="inventario"
            filters={filtrosExport}
            variant="ghost"
            label="Exportar"
            className="h-11 w-full justify-start px-2"
          />
          <div className="sm:hidden">
            <Opcion
              icon={viewMode === "list" ? LayoutGrid : LayoutList}
              label={viewMode === "list" ? "Ver en cuadrícula" : "Ver en lista"}
              onClick={elegir(onCambiarVista)}
            />
          </div>
          <div className="md:hidden">
            <Opcion icon={Trash2} label="Vaciar inventario" destructiva onClick={elegir(onVaciar)} />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function Grupo({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={titulo} className="border-b pb-1 last:border-b-0">
      <p aria-hidden className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{titulo}</p>
      {children}
    </div>
  )
}

interface OpcionProps {
  icon: LucideIcon
  label: string
  detalle?: string
  href?: string
  onClick: () => void
  destructiva?: boolean
}

function Opcion({ icon: Icon, label, detalle, href, onClick, destructiva }: OpcionProps) {
  const contenido = (
    <>
      <Icon className="h-4 w-4 shrink-0" />
      <span className="flex min-w-0 flex-col items-start">
        <span className="font-medium">{label}</span>
        {detalle && <span className="whitespace-normal text-left text-xs font-normal text-muted-foreground">{detalle}</span>}
      </span>
    </>
  )
  const clase = `h-auto min-h-11 w-full justify-start gap-2.5 px-2 py-1.5 ${destructiva ? "text-destructive-text hover:text-destructive-text" : ""}`
  if (href) {
    return (
      <Button asChild variant="ghost" className={clase}>
        <Link href={href} onClick={onClick}>{contenido}</Link>
      </Button>
    )
  }
  return (
    <Button type="button" variant="ghost" className={clase} onClick={onClick}>{contenido}</Button>
  )
}

"use client"

import { useState } from "react"
import { BadgeCheck, ChevronDown, FileDown, FileText, Printer, Receipt, Tag } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { LABEL_SIZE_OPTIONS, printDeviceLabel, type LabelSize } from "@/components/ordenes/print-label"
import { OrdenPapelAviso, OrdenPapelSelect, useOrdenPapel } from "@/components/ordenes/orden-papel-select"
import { ThermalPrintOrden } from "@/components/ordenes/thermal-print-orden"
import { useEtiquetaSize } from "@/components/ordenes/use-etiqueta-size"
import { useCurrency, useTerminologia } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import type { EstadoFisicoPDF } from "@/lib/ordenes/estado-fisico-lineas"
import { etiquetaIdentificadorCorta } from "@/lib/textos-equipo"
import type { OrdenServicio } from "@/types"

type Pedido = "pdf" | "imprimir" | "informe"

interface OrdenImprimirMenuProps {
  orden: OrdenServicio & { organizationName?: string | null; organizationLogoUrl?: string | null }
  /** Estado físico ya cargado por la ficha, para el ticket térmico. */
  estadoFisico: EstadoFisicoPDF | null
  className?: string
}

const ITEM = "max-lg:min-h-11"
const SELECTOR = "h-9 w-full rounded-md border bg-background px-2 text-sm max-lg:h-11"

/** Todas las impresiones de la orden en un solo menú. */
export function OrdenImprimirMenu({ orden, estadoFisico, className }: OrdenImprimirMenuProps) {
  const { timezone } = useCurrency()
  const term = useTerminologia()
  const te = useTextosEquipo()
  const { alert } = useModal()
  const [abierto, setAbierto] = useState(false)
  // Vive afuera del menú: si no, al cerrarse el menú se cerraría también el ticket.
  const [termicaAbierta, setTermicaAbierta] = useState(false)
  const [pedido, setPedido] = useState<Pedido | null>(null)
  // Hoja de esta impresión: arranca en la del taller y solo cambia lo que se le pide al server.
  const ordenPapel = useOrdenPapel()
  const { size: etiquetaSize, ready: etiquetaSizeReady, update: updateEtiquetaSize } = useEtiquetaSize()

  const abrirPdf = async (tipo: Pedido) => {
    setAbierto(false)
    setPedido(tipo)
    try {
      const res = await fetch(tipo === "informe" ? `/api/ordenes/${orden.id}/informe` : ordenPapel.pdfUrl(orden.id))
      if (!res.ok) throw new Error("Error al generar PDF")
      const url = window.URL.createObjectURL(await res.blob())
      const ventana = window.open(url, "_blank")
      if (tipo === "imprimir") ventana?.addEventListener("load", () => ventana.print())
    } catch {
      await alert({
        title: "Error",
        description:
          tipo === "informe"
            ? "No se pudo generar el informe técnico"
            : tipo === "pdf"
              ? "No se pudo abrir el PDF"
              : "No se pudo imprimir el PDF",
        variant: "error",
      })
    } finally {
      setPedido(null)
    }
  }

  const imprimirEtiqueta = (reparado: boolean) => {
    setAbierto(false)
    const fechaBase = reparado ? orden.fechaCompletado : orden.fechaIngreso
    const fecha = (fechaBase ? new Date(fechaBase) : new Date()).toLocaleDateString("es-AR", { timeZone: timezone })
    printDeviceLabel(
      {
        codigoOrden: orden.codigoOrden || `#${orden.numeroOrden}`,
        numeroOrden: orden.numeroOrden,
        clienteNombre: orden.cliente?.nombre || "",
        telefono: orden.telefonoContacto || orden.cliente?.telefono,
        imei: orden.imei,
        identificadorLabel: etiquetaIdentificadorCorta(orden.tipoDispositivo, term("serie")),
        problemaReportado: orden.problemaReportado,
        fechaIngreso: fecha,
        organizationName: orden.organizationName || undefined,
        logoUrl: orden.organizationLogoUrl ?? null,
        ...(reparado && { variant: "reparado" as const, fechaReparacion: fecha }),
      },
      // Antes de que la org responda, no se fuerza el default: printDeviceLabel lo resuelve.
      etiquetaSizeReady ? { size: etiquetaSize } : undefined
    )
  }

  return (
    <>
      <Popover open={abierto} onOpenChange={setAbierto}>
        <PopoverTrigger asChild>
          <Button variant="outline" className={className} loading={pedido !== null}>
            <Printer className="h-4 w-4 mr-2" />
            Imprimir
            <ChevronDown className="h-4 w-4 ml-1 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" collisionPadding={16} aria-label="Imprimir" className="w-72 p-1">
          <DropdownMenuItem type="button" className={ITEM} onClick={() => void abrirPdf("imprimir")}>
            <Printer className="h-4 w-4 mr-2 shrink-0" />
            Imprimir orden
          </DropdownMenuItem>
          <DropdownMenuItem type="button" className={ITEM} onClick={() => void abrirPdf("pdf")}>
            <FileDown className="h-4 w-4 mr-2 shrink-0" />
            Ver PDF
          </DropdownMenuItem>
          <div className="px-2 py-1.5">
            <OrdenPapelSelect
              value={ordenPapel.papel}
              onChange={ordenPapel.setPapel}
              orgDefault={ordenPapel.orgDefault}
              className={SELECTOR}
            />
            <OrdenPapelAviso papel={ordenPapel.papel} className="mt-1.5" />
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            type="button"
            className={ITEM}
            onClick={() => {
              setAbierto(false)
              setTermicaAbierta(true)
            }}
          >
            <Receipt className="h-4 w-4 mr-2 shrink-0" />
            Ticket térmico
          </DropdownMenuItem>
          <DropdownMenuItem type="button" className={ITEM} onClick={() => void abrirPdf("informe")}>
            <FileText className="h-4 w-4 mr-2 shrink-0" />
            <span>
              Informe técnico
              <span className="block text-xs text-muted-foreground">Para el cliente: diagnóstico, trabajo y fotos</span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem type="button" className={ITEM} onClick={() => imprimirEtiqueta(false)} title={`Etiqueta para ${te.el}`}>
            <Tag className="h-4 w-4 mr-2 shrink-0" />
            Etiqueta
          </DropdownMenuItem>
          {orden.estado === "REPARADO" && (
            <DropdownMenuItem
              type="button"
              className={ITEM}
              onClick={() => imprimirEtiqueta(true)}
              title={`Etiqueta de reparado para pegar en ${te.el}`}
            >
              <BadgeCheck className="h-4 w-4 mr-2 shrink-0" />
              Etiqueta de reparado
            </DropdownMenuItem>
          )}
          <div className="px-2 py-1.5">
            <select
              value={etiquetaSize}
              onChange={(e) => {
                void updateEtiquetaSize(e.target.value as LabelSize).then((guardado) => {
                  if (!guardado) toast.warning("No se pudo guardar para todo el taller. Queda solo en este equipo.")
                })
              }}
              className={SELECTOR}
              aria-label="Tamaño de etiqueta (se guarda para todo el taller)"
            >
              {LABEL_SIZE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </PopoverContent>
      </Popover>
      <ThermalPrintOrden
        orden={{ ...orden, estadoFisico }}
        open={termicaAbierta}
        onOpenChange={setTermicaAbierta}
      />
    </>
  )
}

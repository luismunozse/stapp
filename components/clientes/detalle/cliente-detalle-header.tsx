"use client"

import Link from "next/link"
import { AppTitleSync } from "@/components/layout/app-title"
import { useRouter } from "next/navigation"
import { ArrowLeft, User, Building2, Edit, Plus, Wrench, Receipt } from "lucide-react"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useCurrency } from "@/contexts/currency-context"
import { getTaxIdLabel, getPersonalIdLabel } from "@/lib/countries"
import { useHasFeature } from "@/hooks/use-subscription"
import { TipoPrecioBadge } from "@/components/clientes/tipo-precio-badge"
import type { ResumenDeudaCliente } from "@/lib/cliente-deuda-resumen"
import type { Cliente } from "@/types"

const TONE_CLASS = {
  destructive: "text-destructive-text",
  info: "text-info-text",
  muted: "text-muted-foreground",
} as const

interface ClienteDetalleHeaderProps {
  cliente: Cliente
  resumen: ResumenDeudaCliente
  // The debt request failed (not just loading)
  deudaError?: boolean
  /** Llegó el saldo de la cuenta corriente. Sin él no se muestra $0. */
  saldoConocido?: boolean
  /** Falló el pedido del saldo (no es que esté cargando). */
  saldoError?: boolean
  // Debt is scoped to the active sucursal while the balance below is org-wide
  porSucursal?: boolean
  /** Sin permiso para ver la deuda de clientes (TECNICO sin `tecnicos_ven_deuda_clientes`). */
  deudaOculta?: boolean
  /** Teléfono oculto para este usuario (TECNICO sin `tecnicos_ven_telefono_clientes`). */
  telefonoOculto?: boolean
  /** null mientras no se sabe. */
  totalOrdenes: number | null
  onEdit: () => void
  onWhatsApp: () => void
}

export function ClienteDetalleHeader({
  cliente, resumen, deudaError = false, saldoConocido = true, saldoError = false, porSucursal = false, deudaOculta = false, telefonoOculto = false, totalOrdenes, onEdit, onWhatsApp,
}: ClienteDetalleHeaderProps) {
  const { formatPrice, pais } = useCurrency()
  const router = useRouter()
  const esEmpresa = cliente.tipoCliente === "EMPRESA"
  const { hasFeature: hasCotizaciones, loading: cotizacionesLoading } = useHasFeature("cotizaciones_online")
  const puedeCotizar = cotizacionesLoading || hasCotizaciones

  return (
    <div>
      {/* Only the identity row sticks, and only where there is no fixed mobile topbar (lg+). */}
      <div className="bg-background lg:border-b pb-3 sm:-mx-6 sm:px-6 sm:pb-4 lg:sticky lg:top-0 lg:z-10">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3 sm:pt-4">
          {/* Phones: the back arrow lives in the app bar (AppTitleSync) */}
          <AppTitleSync title="Cliente" backHref="/clientes" />
          <Link href="/clientes" className="shrink-0 flex h-10 w-10 items-center justify-center -ml-2 rounded-lg hover:bg-accent transition-colors max-lg:hidden" aria-label="Volver a clientes">
            <ArrowLeft className="h-5 w-5 text-muted-foreground" />
          </Link>
          <div className={`h-11 w-11 rounded-full flex items-center justify-center shrink-0 ${esEmpresa ? "bg-warning/10" : "bg-primary/10"}`}>
            {esEmpresa ? <Building2 className="h-5 w-5 text-warning-text" /> : <User className="h-5 w-5 text-primary" />}
          </div>
          <div className="flex-1 min-w-0 basis-40">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-2xl font-bold leading-tight break-words min-w-0">{cliente.nombre}</h1>
              {esEmpresa && (
                <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-warning/10 text-warning-700">Empresa</span>
              )}
              <TipoPrecioBadge tipoPrecio={cliente.tipoPrecio} />
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2">
              {cliente.telefono ? <span>{cliente.telefono}</span> : telefonoOculto ? <span>Teléfono oculto</span> : null}
              {cliente.email && <span className="break-all">{cliente.telefono || telefonoOculto ? "· " : ""}{cliente.email}</span>}
              {(cliente.cuit || cliente.dni) && <span>· {cliente.cuit ? `${getTaxIdLabel(pais)} ${cliente.cuit}` : `${getPersonalIdLabel(pais)} ${cliente.dni}`}</span>}
            </p>
          </div>
          {/* Own row under the name on mobile (labels stay visible, so no icon-only buttons) */}
          <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0 sm:gap-1.5">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="default" size="sm" className="h-9 flex-1 gap-1.5 sm:flex-none">
                  <Plus className="h-4 w-4" /> Nuevo
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-44 p-1">
                <button
                  type="button"
                  className="flex items-center gap-2 w-full px-3 py-2.5 text-sm rounded-md hover:bg-accent transition-colors"
                  onClick={() => router.push(`/ordenes?clienteId=${cliente.id}`)}
                >
                  <Wrench className="h-4 w-4" /> Nueva orden
                </button>
                {puedeCotizar && (
                  <button
                    type="button"
                    className="flex items-center gap-2 w-full px-3 py-2.5 text-sm rounded-md hover:bg-accent transition-colors"
                    onClick={() => router.push(`/cotizaciones?clienteId=${cliente.id}`)}
                  >
                    <Receipt className="h-4 w-4" /> Nuevo presupuesto
                  </button>
                )}
              </PopoverContent>
            </Popover>
            <Button variant="outline" size="sm" onClick={onEdit} className="h-9 flex-1 gap-1.5 sm:flex-none">
              <Edit className="h-4 w-4" /> Editar
            </Button>
            {!telefonoOculto && (
              <Button variant="outline" size="sm" onClick={onWhatsApp} className="h-9 flex-1 gap-1.5 sm:flex-none">
                <WhatsAppIcon className="h-4 w-4 text-success-text" /> WhatsApp
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* En el celular los montos se llevan el ancho: en tres columnas iguales se salían del recuadro. */}
      <div className={`grid ${deudaOculta ? "grid-cols-2" : "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:grid-cols-3"} gap-2 sm:gap-3 mt-1 lg:mt-4`}>
        {!deudaOculta && <Card><CardContent className="px-2 py-3 sm:p-3 text-center">
          <div className="text-xs text-muted-foreground">Debe</div>
          {resumen.debe === null && deudaError ? (
            <div
              className="text-sm sm:text-base font-medium text-muted-foreground"
              title="No se pudo cargar la deuda. Recargá la página para reintentar."
            >
              No disponible
            </div>
          ) : (
            <div className={`text-sm sm:text-lg font-bold tabular-nums break-words ${TONE_CLASS[resumen.debeTone]}`}>
              {resumen.debe === null ? "—" : formatPrice(resumen.debe)}
            </div>
          )}
          {porSucursal && resumen.debe !== null && (
            <div className="text-xs text-muted-foreground">en esta sucursal</div>
          )}
        </CardContent></Card>}
        <Card><CardContent className="px-2 py-3 sm:p-3 text-center">
          <div className="text-xs text-muted-foreground">A favor</div>
          {saldoError ? (
            <div
              className="text-sm sm:text-base font-medium text-muted-foreground"
              title="No se pudo cargar el saldo. Recargá la página para reintentar."
            >
              No disponible
            </div>
          ) : (
            <div className={`text-sm sm:text-lg font-bold tabular-nums break-words ${TONE_CLASS[resumen.aFavorTone]}`}>
              {saldoConocido ? formatPrice(resumen.aFavor) : "—"}
            </div>
          )}
        </CardContent></Card>
        <Card><CardContent className="px-2 py-3 sm:p-3 text-center">
          <div className="text-xs text-muted-foreground"># Órdenes</div>
          <div className="text-sm sm:text-lg font-bold tabular-nums">{totalOrdenes ?? "—"}</div>
        </CardContent></Card>
      </div>
    </div>
  )
}

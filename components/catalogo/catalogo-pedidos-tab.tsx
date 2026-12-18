"use client"

import { useEffect, useState } from "react"
import useSWR from "swr"
import Link from "next/link"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { AlertTriangle, Clock, CheckCircle2, Loader2, Phone, RefreshCw, ShoppingBag, ShoppingCart, XCircle, ExternalLink, Receipt } from "lucide-react"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { resolvePlantilla } from "@/lib/whatsapp/plantillas-catalog"
import { formatPhoneForWhatsApp } from "@/lib/notifications/whatsapp-templates"
import { useCurrency } from "@/contexts/currency-context"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { listaItemsMensaje, textoVencimiento, tienePrecioPendiente, type EstadoPedido, type FiltroPedidos } from "@/lib/catalogo/pedidos"

export interface PedidoCatalogo {
  id: string
  numero: string
  estado: EstadoPedido
  total: number
  notas: string | null
  creadoAt: string
  confirmadoAt: string | null
  reservaVenceAt: string | null
  publicToken: string | null
  cuponCodigo: string | null
  cliente: { id: string; nombre: string; telefono: string | null; email: string | null } | null
  items: Array<{
    id: string
    descripcion: string
    cantidad: number
    precioUnitario: number
    inventarioId: string | null
    catalogoItemId: string | null
    varianteEtiqueta: string | null
  }>
  venta: { id: string; numero: number; estado: string } | null
}

const FILTROS: Array<{ value: FiltroPedidos; label: string }> = [
  { value: "pendientes", label: "Por atender" },
  { value: "vencidos", label: "Vencidos" },
  { value: "cobrados", label: "Cobrados" },
  { value: "cancelados", label: "Cancelados" },
]

const ESTADO_BADGE: Record<EstadoPedido, { label: string; className: string }> = {
  nuevo: { label: "Nuevo", className: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900" },
  vencido: { label: "Reserva vencida", className: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900" },
  confirmado: { label: "Confirmado", className: "bg-green-50 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-900" },
  cobrado: { label: "Cobrado", className: "bg-muted text-muted-foreground" },
  cancelado: { label: "Cancelado", className: "bg-muted text-muted-foreground" },
}

function hace(iso: string) {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (min < 1) return "recién"
  if (min < 60) return `hace ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.floor(h / 24)
  return `hace ${d} día${d > 1 ? "s" : ""}`
}

interface Props {
  /** Avisa cuántos pedidos nuevos hay, para el contador de la pestaña. */
  onNuevos?: (n: number) => void
  /** Pedido a resaltar (viene del link de la notificación). */
  destacadoId?: string | null
}

export function CatalogoPedidosTab({ onNuevos, destacadoId }: Props) {
  const { organizationName, pais, formatPrice } = useCurrency()
  const [filtro, setFiltro] = useState<FiltroPedidos>("pendientes")
  const [actuando, setActuando] = useState<string | null>(null)
  const [cancelando, setCancelando] = useState<PedidoCatalogo | null>(null)
  const [cancelandoVencidos, setCancelandoVencidos] = useState(false)
  const [cancelandoTodos, setCancelandoTodos] = useState(false)
  const [plantillas, setPlantillas] = useState<Record<string, string> | null>(null)

  useEffect(() => {
    let cancelado = false
    fetch("/api/notificaciones/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelado && d?.plantillasWhatsapp) setPlantillas(d.plantillasWhatsapp)
      })
      .catch(() => {})
    return () => {
      cancelado = true
    }
  }, [])

  const { data, error: swrError, isLoading, isValidating, mutate } = useSWR<{ pedidos: PedidoCatalogo[]; nuevos: number; vencidos?: number }>(
    `/api/catalogo/pedidos?filtro=${filtro}`,
    async (url: string) => {
      const res = await fetch(url)
      const body = await res.json().catch(() => null)
      if (!res.ok || !body) throw new Error(body?.error || "No se pudieron cargar los pedidos")
      return body
    },
    { onSuccess: (d) => onNuevos?.(d.nuevos ?? 0) },
  )
  const pedidos = data?.pedidos ?? []
  const loading = isLoading || isValidating
  const error = swrError ? (swrError as Error).message : null
  const cargar = async () => {
    await mutate()
  }
  // El contador de vencidos llega con cualquier filtro.
  const vencidos = data?.vencidos ?? 0

  const linkWhatsApp = (p: PedidoCatalogo): string | null => {
    if (!p.cliente?.telefono) return null
    const mensaje = resolvePlantilla(
      "catalogo_pedido_confirmado",
      {
        cliente: p.cliente.nombre,
        numero_pedido: p.numero,
        items: listaItemsMensaje(p.items),
        total: formatPrice(p.total),
        empresa: organizationName,
      },
      plantillas,
    )
    return `https://wa.me/${formatPhoneForWhatsApp(p.cliente.telefono, pais)}?text=${encodeURIComponent(mensaje)}`
  }

  /** Acepta el pedido. Devuelve false si el servidor lo rechazó (ya avisado). */
  const aceptar = async (p: PedidoCatalogo): Promise<boolean> => {
    const res = await fetch(`/api/cotizaciones/${p.id}/aprobar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
    if (res.ok) return true
    const data = await res.json().catch(() => null)
    toast.error(data?.error || "No se pudo confirmar el pedido")
    return false
  }

  const confirmar = async (p: PedidoCatalogo) => {
    const wa = linkWhatsApp(p)
    // La ventana se abre en el click: abrirla después del await la bloquea el navegador.
    const ventana = wa ? window.open("", "_blank") : null
    setActuando(p.id)
    try {
      const ok = await aceptar(p)
      if (!ok) {
        ventana?.close()
        return
      }
      if (ventana && wa) {
        ventana.location.href = wa
        toast.success(`Pedido ${p.numero} confirmado. Mandale el mensaje por WhatsApp.`)
      } else {
        toast.success(`Pedido ${p.numero} confirmado.`)
      }
      await cargar()
    } finally {
      setActuando(null)
    }
  }

  const rechazar = (id: string) =>
    fetch(`/api/cotizaciones/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ estado: "RECHAZADA" }),
    })

  const cancelar = async () => {
    if (!cancelando) return
    const p = cancelando
    setActuando(p.id)
    try {
      const res = await rechazar(p.id)
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        toast.error(data?.error || "No se pudo cancelar el pedido")
        return
      }
      toast.success(`Pedido ${p.numero} cancelado. El stock volvió a estar disponible.`)
      setCancelando(null)
      await cargar()
    } finally {
      setActuando(null)
    }
  }

  // Uno por uno: son pocos y así cada pedido suelta su reserva con la misma regla que al cancelarlo a mano.
  const cancelarVencidos = async () => {
    const lista = pedidos.filter((p) => p.estado === "vencido")
    setCancelandoTodos(true)
    let fallidos = 0
    try {
      for (const p of lista) {
        const res = await rechazar(p.id).catch(() => null)
        if (!res?.ok) fallidos++
      }
      const ok = lista.length - fallidos
      if (fallidos === 0) toast.success(`${ok} pedido${ok !== 1 ? "s" : ""} vencido${ok !== 1 ? "s" : ""} cancelado${ok !== 1 ? "s" : ""}.`)
      else toast.error(`Se cancelaron ${ok} y ${fallidos} no se pudieron cancelar. Probá de nuevo.`)
      setCancelandoVencidos(false)
      await cargar()
    } finally {
      setCancelandoTodos(false)
    }
  }

  const cantidadVencidosVisibles = filtro === "vencidos" ? pedidos.filter((p) => p.estado === "vencido").length : 0

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <ShoppingBag className="h-4 w-4" />
              Pedidos del catálogo
            </CardTitle>
            <CardDescription>
              Confirmá el pedido para avisarle al cliente y cobralo en el POS cuando pase a retirarlo. El stock queda apartado mientras tanto.
            </CardDescription>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void cargar()} disabled={loading} className="gap-1.5">
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Actualizar
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5 pt-2" role="group" aria-label="Filtrar pedidos">
          {FILTROS.map((f) => (
            <Button
              key={f.value}
              size="sm"
              variant={filtro === f.value ? "default" : "outline"}
              onClick={() => setFiltro(f.value)}
              aria-pressed={filtro === f.value}
            >
              {f.label}
              {f.value === "vencidos" && vencidos > 0 && <span className="tabular-nums">{` (${vencidos})`}</span>}
            </Button>
          ))}
          {cantidadVencidosVisibles > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="gap-1.5 text-destructive-text ml-auto"
              onClick={() => setCancelandoVencidos(true)}
              disabled={cancelandoTodos}
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancelar todos
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {loading && pedidos.length === 0 ? (
          <div className="flex justify-center py-10 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : error ? (
          <div className="py-8 text-center text-sm text-destructive-text">{error}</div>
        ) : pedidos.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground">
            {filtro === "pendientes"
              ? "No hay pedidos por atender. Cuando un cliente haga un pedido desde tu catálogo, aparece acá."
              : filtro === "vencidos"
                ? "No hay pedidos vencidos. Acá quedan los pedidos que el cliente no vino a buscar a tiempo."
                : filtro === "cobrados"
                ? "Todavía no cobraste pedidos del catálogo."
                : "No hay pedidos cancelados."}
          </div>
        ) : (
          <ul className="space-y-3">
            {pedidos.map((p) => {
              const badge = ESTADO_BADGE[p.estado]
              const wa = linkWhatsApp(p)
              const ocupado = actuando === p.id
              const pendiente = p.estado === "nuevo" || p.estado === "vencido" || p.estado === "confirmado"
              const unidades = p.items.reduce((s, i) => s + i.cantidad, 0)
              const sinPrecio = pendiente && tienePrecioPendiente(p.items)
              return (
                <li
                  key={p.id}
                  className={cn(
                    "rounded-lg border p-3",
                    destacadoId === p.id && "ring-2 ring-primary",
                    !pendiente && "bg-muted/30",
                  )}
                  data-testid={`pedido-${p.numero}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-semibold">{p.cliente?.nombre ?? "Sin nombre"}</h4>
                        <Badge variant="outline" className={badge.className}>
                          {badge.label}
                        </Badge>
                        <span className="text-xs text-muted-foreground">Pedido {p.numero}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground mt-0.5">
                        {p.cliente?.telefono && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="h-3 w-3" />
                            {p.cliente.telefono}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {hace(p.creadoAt)}
                        </span>
                        {p.estado === "nuevo" && p.reservaVenceAt && (
                          <span>Reserva: {textoVencimiento(new Date(p.reservaVenceAt))}</span>
                        )}
                        {p.estado === "vencido" && <span>La reserva venció: el stock ya no está apartado</span>}
                        {p.estado === "confirmado" && <span>Stock apartado hasta que lo cobres o lo canceles</span>}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold tabular-nums">{formatPrice(p.total)}</div>
                      <div className="text-xs text-muted-foreground">
                        {unidades} unidad{unidades !== 1 ? "es" : ""}
                      </div>
                    </div>
                  </div>

                  <ul className="text-xs space-y-0.5 mb-2">
                    {p.items.map((i) => (
                      <li key={i.id} className="flex justify-between gap-2">
                        <span className="truncate">
                          {i.cantidad}× {i.descripcion}
                        </span>
                        {i.precioUnitario > 0 ? (
                          <span className="text-muted-foreground tabular-nums">{formatPrice(i.precioUnitario * i.cantidad)}</span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-300 font-medium">Sin precio</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {sinPrecio && (
                    <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300 mb-2" data-testid="pedido-sin-precio">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px" />
                      Tiene productos publicados sin precio. Pasale el precio al cliente y cargalo en el POS antes de cobrar.
                    </p>
                  )}
                  {p.notas && <p className="text-xs text-muted-foreground italic mb-2">“{p.notas}”</p>}

                  <div className="flex flex-wrap gap-1.5 pt-2 border-t">
                    {(p.estado === "nuevo" || p.estado === "vencido") && (
                      <Button
                        size="sm"
                        className="gap-1.5 bg-[#128C7E] text-white hover:bg-[#0f7a6e]"
                        onClick={() => void confirmar(p)}
                        disabled={ocupado}
                        title={wa ? undefined : "El cliente no dejó teléfono"}
                      >
                        {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        {wa ? "Confirmar y avisar" : "Confirmar"}
                      </Button>
                    )}
                    {p.estado === "confirmado" && wa && (
                      <Button asChild size="sm" variant="outline" className="gap-1.5">
                        <a href={wa} target="_blank" rel="noreferrer">
                          <WhatsAppIcon className="h-3.5 w-3.5 text-[#128C7E]" />
                          Avisar por WhatsApp
                        </a>
                      </Button>
                    )}
                    {pendiente && (
                      // El POS arma el carrito con el pedido y, al cobrar, suelta su reserva y lo marca cobrado.
                      <Button asChild size="sm" variant="outline" className="gap-1.5">
                        <Link href={`/pos?pedido=${p.id}`}>
                          <ShoppingCart className="h-3.5 w-3.5" />
                          Cobrar en el POS
                        </Link>
                      </Button>
                    )}
                    {p.venta && p.estado === "cobrado" && (
                      <Button asChild size="sm" variant="outline" className="gap-1.5">
                        <Link href={`/ventas/${p.venta.id}`}>
                          <Receipt className="h-3.5 w-3.5" />
                          Venta #{p.venta.numero}
                        </Link>
                      </Button>
                    )}
                    <Button asChild size="sm" variant="ghost" className="gap-1.5">
                      <Link href={`/cotizaciones?abrir=${p.id}`}>
                        <ExternalLink className="h-3.5 w-3.5" />
                        Detalle
                      </Link>
                    </Button>
                    {pendiente && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="gap-1.5 text-destructive-text ml-auto"
                        onClick={() => setCancelando(p)}
                        disabled={ocupado}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancelar
                      </Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!cancelando}
        onOpenChange={(o) => !o && setCancelando(null)}
        title={`¿Cancelar el pedido ${cancelando?.numero ?? ""}?`}
        description="El stock apartado vuelve a estar disponible en el catálogo y en el POS. Un pedido cancelado no se puede reabrir."
        variant="danger"
        confirmText="Cancelar pedido"
        cancelText="Volver"
        loading={!!cancelando && actuando === cancelando.id}
        onConfirm={() => void cancelar()}
      />

      <ConfirmDialog
        open={cancelandoVencidos}
        onOpenChange={(o) => !o && !cancelandoTodos && setCancelandoVencidos(false)}
        title={`¿Cancelar ${cantidadVencidosVisibles} pedido${cantidadVencidosVisibles !== 1 ? "s" : ""} vencido${cantidadVencidosVisibles !== 1 ? "s" : ""}?`}
        description="Son pedidos que el cliente no vino a buscar y ya no tienen stock apartado. Pasan a Cancelados y no se pueden reabrir."
        variant="danger"
        confirmText="Cancelar todos"
        cancelText="Volver"
        loading={cancelandoTodos}
        onConfirm={() => void cancelarVencidos()}
      />

    </Card>
  )
}

"use client"

import { useState, useMemo } from "react"
import useSWR from "swr"
import { useSession } from "next-auth/react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge, PaymentStatusBadge } from "@/components/ui/badge"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  FileText,
  Plus,
  ChevronDown,
  ChevronUp,
  Trash2,
  Ban,
  Eye,
  LayoutList,
  LayoutGrid,
  MoreHorizontal,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useCurrency } from "@/contexts/currency-context"
import { PagoForm } from "./pago-form"
import { PagosHistorial } from "./pagos-historial"
import { GenerarFacturaModal } from "./generar-factura-modal"
import { toast } from "sonner"
import { ListaAnimada } from "@/components/ui/lista-animada"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

type EstadoPagoType = "PENDIENTE" | "PAGADO_PARCIAL" | "PAGADO" | "ANULADA" | ""

export function FacturacionList() {
  const { data: session } = useSession()
  const isAdmin = session?.user?.role === "ADMIN"
  const { formatPrice, formatDate } = useCurrency()

  const [estadoPago, setEstadoPago] = useState<EstadoPagoType>("")
  const [showPagoForm, setShowPagoForm] = useState<string | null>(null)
  const [expandedFactura, setExpandedFactura] = useState<string | null>(null)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [voidDialogOpen, setVoidDialogOpen] = useState(false)
  const [selectedFactura, setSelectedFactura] = useState<any>(null)
  const [actionLoading, setActionLoading] = useState(false)
  const [viewMode, setViewMode] = useState<"detail" | "list">("detail")
  const [showGenerarModal, setShowGenerarModal] = useState(false)

  const apiUrl = useMemo(() => {
    const params = new URLSearchParams()
    if (estadoPago) params.append("estadoPago", estadoPago)
    return `/api/facturacion?${params.toString()}`
  }, [estadoPago])

  const { data, error, isLoading: loading, mutate } = useSWR<any[]>(
    apiUrl, leerApi,
    { revalidateOnFocus: false, dedupingInterval: 5000 }
  )
  const facturas = data ?? []

  const toggleExpanded = (facturaId: string) => {
    setExpandedFactura(expandedFactura === facturaId ? null : facturaId)
  }

  const handleDeleteClick = (factura: any) => {
    setSelectedFactura(factura)
    setDeleteDialogOpen(true)
  }

  const handleVoidClick = (factura: any) => {
    setSelectedFactura(factura)
    setVoidDialogOpen(true)
  }

  const handleDelete = async () => {
    if (!selectedFactura) return
    setActionLoading(true)
    try {
      const res = await fetch(`/api/facturacion/${selectedFactura.id}`, {
        method: "DELETE",
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Error al eliminar remito")
      }
      setDeleteDialogOpen(false)
      setSelectedFactura(null)
      mutate()
    } catch (error) {
      console.error("Error deleting factura:", error)
      toast.error(error instanceof Error ? error.message : "No se pudo eliminar el remito")
    } finally {
      setActionLoading(false)
    }
  }

  const handleVoid = async () => {
    if (!selectedFactura) return
    setActionLoading(true)
    try {
      const res = await fetch(`/api/facturacion/${selectedFactura.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estadoPago: "ANULADA" }),
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Error al anular remito")
      }
      setVoidDialogOpen(false)
      setSelectedFactura(null)
      mutate()
    } catch (error) {
      console.error("Error voiding factura:", error)
      toast.error(error instanceof Error ? error.message : "No se pudo anular el remito")
    } finally {
      setActionLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-3">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="rounded-lg border bg-card p-4 flex gap-4">
            <div className="h-4 bg-muted animate-pulse rounded w-20" />
            <div className="h-4 bg-muted animate-pulse rounded flex-1" />
            <div className="h-4 bg-muted animate-pulse rounded w-24" />
            <div className="h-4 bg-muted animate-pulse rounded w-16" />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <Select
          value={estadoPago || "all"}
          onValueChange={(value) => setEstadoPago(value === "all" ? "" : value as EstadoPagoType)}
        >
          <SelectTrigger aria-label="Filtrar por estado de pago" className="w-full sm:w-auto sm:min-w-[200px]">
            <SelectValue placeholder="Todos los estados" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos los estados</SelectItem>
            <SelectItem value="PENDIENTE">Pendiente</SelectItem>
            <SelectItem value="PAGADO_PARCIAL">Pago parcial</SelectItem>
            <SelectItem value="PAGADO">Cobrado</SelectItem>
            <SelectItem value="ANULADA">Anulada</SelectItem>
          </SelectContent>
        </Select>
        <Button onClick={() => setShowGenerarModal(true)}>
          <Plus className="mr-2 h-4 w-4" />
          Generar remito
        </Button>
        <div className="flex border rounded-lg overflow-hidden ml-auto">
          <Button aria-label="Vista detallada"
            variant={viewMode === "detail" ? "default" : "ghost"}
            size="sm"
            className="rounded-none"
            onClick={() => setViewMode("detail")}
          >
            <LayoutGrid className="h-4 w-4" />
          </Button>
          <Button aria-label="Vista de lista"
            variant={viewMode === "list" ? "default" : "ghost"}
            size="sm"
            className="rounded-none"
            onClick={() => setViewMode("list")}
          >
            <LayoutList className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {error && <ErrorDeCarga que="los remitos" error={error} conDatos={!!data} onReintentar={() => mutate()} />}

      {error && !data ? null : facturas.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            {estadoPago ? (
              <div className="space-y-3">
                <p>Ningún remito tiene ese estado</p>
                <Button size="sm" variant="outline" onClick={() => setEstadoPago("")}>
                  Ver todos
                </Button>
              </div>
            ) : (
              "No hay remitos registrados"
            )}
          </CardContent>
        </Card>
      ) : viewMode === "list" ? (
        /* ========== VISTA LISTA ========== */
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-background">
                <tr className="border-b bg-muted/50">
                  <th className="text-left p-3 font-medium">Remito</th>
                  <th className="text-left p-3 font-medium">Origen</th>
                  <th className="text-left p-3 font-medium hidden sm:table-cell">Cliente</th>
                  <th className="text-left p-3 font-medium hidden md:table-cell">Fecha</th>
                  <th className="text-right p-3 font-medium">Total</th>
                  <th className="text-right p-3 font-medium hidden sm:table-cell">Pendiente</th>
                  <th className="text-center p-3 font-medium">Estado</th>
                  <th className="text-center p-3 font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {facturas.map((factura) => {
                  const pendiente = factura.total - (factura.montoAbonado || 0)
                  const isExpanded = expandedFactura === factura.id
                  const showingPagoForm = showPagoForm === factura.id

                  return (
                    <>
                      <tr key={factura.id} className="border-b hover:bg-muted/30 transition-colors">
                        <td className="p-3 font-medium">{factura.numeroFactura}</td>
                        <td className="p-3 text-muted-foreground">
                          <div className="flex items-center gap-2">
                            <Badge variant={factura.origen === "venta" ? "infoSoft" : "outline"}>
                              {factura.origen === "venta" ? "Venta" : "Orden"}
                            </Badge>
                            {factura.origen === "venta" ? (
                              <Link href={`/ventas/${factura.venta.id}`} className="hover:underline">
                                V{String(factura.venta.numeroVenta).padStart(4, "0")}
                              </Link>
                            ) : (
                              <Link href={`/ordenes/${factura.orden.id}`} className="hover:underline">
                                {factura.orden.codigoOrden || `#${factura.orden.numeroOrden}`}
                              </Link>
                            )}
                          </div>
                        </td>
                        <td className="p-3 hidden sm:table-cell">
                          {factura.origen === "venta" ? factura.venta.clienteNombre : factura.orden.cliente.nombre}
                        </td>
                        <td className="p-3 hidden md:table-cell text-muted-foreground">{formatDate(factura.fecha)}</td>
                        <td className="p-3 text-right font-medium">{formatPrice(factura.total)}</td>
                        <td className="p-3 text-right hidden sm:table-cell">
                          <span className={pendiente > 0 ? "text-destructive-text font-medium" : "text-success-text"}>
                            {formatPrice(pendiente)}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <PaymentStatusBadge status={factura.estadoPago} showIcon />
                        </td>
                        <td className="p-3">
                          {/* Mobile: kebab menu */}
                          <div className="sm:hidden flex items-center justify-center">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" aria-label="Acciones">
                                  <MoreHorizontal className="h-5 w-5" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                  onClick={() => window.open(`/api/facturacion/${factura.id}/pdf`, "_blank")}
                                >
                                  <Eye className="h-4 w-4 mr-2" />
                                  Ver PDF
                                </DropdownMenuItem>
                                {factura.origen !== "venta" && factura.estadoPago !== "PAGADO" && factura.estadoPago !== "ANULADA" && (
                                  <DropdownMenuItem
                                    onClick={() => setShowPagoForm(showingPagoForm ? null : factura.id)}
                                  >
                                    <Plus className="h-4 w-4 mr-2" />
                                    Registrar pago
                                  </DropdownMenuItem>
                                )}
                                {factura.origen !== "venta" && factura.pagos && factura.pagos.length > 0 && (
                                  <DropdownMenuItem
                                    onClick={() => toggleExpanded(factura.id)}
                                  >
                                    {isExpanded ? (
                                      <ChevronUp className="h-4 w-4 mr-2" />
                                    ) : (
                                      <ChevronDown className="h-4 w-4 mr-2" />
                                    )}
                                    Historial de pagos
                                  </DropdownMenuItem>
                                )}
                                {isAdmin && factura.estadoPago !== "ANULADA" && (
                                  <>
                                    <DropdownMenuItem onClick={() => handleVoidClick(factura)}>
                                      <Ban className="h-4 w-4 mr-2" />
                                      Anular
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onClick={() => handleDeleteClick(factura)}
                                      className="text-destructive-text hover:text-destructive-text"
                                    >
                                      <Trash2 className="h-4 w-4 mr-2" />
                                      Eliminar
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                          {/* Desktop: inline row */}
                          <div className="hidden sm:flex items-center justify-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => window.open(`/api/facturacion/${factura.id}/pdf`, "_blank")}
                              title="Ver PDF"
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            {factura.origen !== "venta" && factura.estadoPago !== "PAGADO" && factura.estadoPago !== "ANULADA" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setShowPagoForm(showingPagoForm ? null : factura.id)}
                                title="Registrar pago"
                              >
                                <Plus className="h-4 w-4" />
                              </Button>
                            )}
                            {factura.origen !== "venta" && factura.pagos && factura.pagos.length > 0 && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => toggleExpanded(factura.id)}
                                title="Historial de pagos"
                              >
                                {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                              </Button>
                            )}
                            {isAdmin && factura.estadoPago !== "ANULADA" && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleVoidClick(factura)}
                                  title="Anular"
                                >
                                  <Ban className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleDeleteClick(factura)}
                                  title="Eliminar"
                                  className="text-destructive-text hover:text-destructive-text"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                      {(showingPagoForm || isExpanded) && (
                        <tr key={`${factura.id}-expanded`}>
                          <td colSpan={8} className="p-3 bg-muted/20">
                            {showingPagoForm && (
                              <PagoForm
                                facturaId={factura.id}
                                total={factura.total}
                                montoAbonado={factura.montoAbonado || 0}
                                clienteId={factura.orden?.cliente?.id}
                                onClose={() => setShowPagoForm(null)}
                                onSuccess={() => {
                                  setShowPagoForm(null)
                                  mutate()
                                }}
                              />
                            )}
                            {isExpanded && factura.pagos && <PagosHistorial pagos={factura.pagos} />}
                          </td>
                        </tr>
                      )}
                    </>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        /* ========== VISTA DETALLE (cards) ========== */
        <ListaAnimada ids={facturas.map((x) => x.id)} className="space-y-4">
          {facturas.map((factura) => {
            const pendiente = factura.total - (factura.montoAbonado || 0)
            const isExpanded = expandedFactura === factura.id
            const showingPagoForm = showPagoForm === factura.id

            return (
              <Card key={factura.id}>
                <CardHeader>
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0">
                      <CardTitle className="text-lg flex items-center gap-2">
                        <FileText className="h-5 w-5 shrink-0" />
                        Remito {factura.numeroFactura}
                      </CardTitle>
                      <div className="text-sm text-muted-foreground mt-1 flex flex-wrap items-center gap-2">
                        <Badge variant={factura.origen === "venta" ? "infoSoft" : "outline"}>
                          {factura.origen === "venta" ? "Venta" : "Orden"}
                        </Badge>
                        {factura.origen === "venta" ? (
                          <Link href={`/ventas/${factura.venta.id}`} className="hover:underline">
                            V{String(factura.venta.numeroVenta).padStart(4, "0")} - {factura.venta.clienteNombre}
                          </Link>
                        ) : (
                          <Link href={`/ordenes/${factura.orden.id}`} className="hover:underline">
                            {factura.orden.codigoOrden || `#${factura.orden.numeroOrden}`} - {factura.orden.cliente.nombre}
                          </Link>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => window.open(`/api/facturacion/${factura.id}/pdf`, "_blank")}
                      >
                        <Eye className="mr-2 h-4 w-4" />
                        Ver PDF
                      </Button>
                      <PaymentStatusBadge status={factura.estadoPago} showIcon />
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-medium">Fecha:</span>
                    {formatDate(factura.fecha)}
                  </div>

                  {/* Resumen financiero */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-4 p-3 bg-muted rounded-lg">
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Total</div>
                      <div className="font-bold text-base sm:text-lg break-words">{formatPrice(factura.total)}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Abonado</div>
                      <div className="font-medium text-base sm:text-lg text-success-text break-words">
                        {formatPrice(factura.montoAbonado || 0)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Pendiente</div>
                      <div className="font-medium text-base sm:text-lg text-destructive-text break-words">
                        {formatPrice(factura.total - (factura.montoAbonado || 0))}
                      </div>
                    </div>
                  </div>

                  {/* Balance pendiente */}
                  {factura.origen !== "venta" && factura.estadoPago !== "PAGADO" && factura.estadoPago !== "ANULADA" && (
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3 border border-dashed rounded-lg">
                      <div>
                        <div className="text-sm text-muted-foreground">Pendiente de pago</div>
                        <div className="text-xl font-bold text-destructive-text">
                          {formatPrice(pendiente)}
                        </div>
                      </div>
                      <Button
                        onClick={() => setShowPagoForm(showingPagoForm ? null : factura.id)}
                        variant={showingPagoForm ? "outline" : "default"}
                        className="w-full sm:w-auto"
                      >
                        <Plus className="mr-2 h-4 w-4" />
                        Registrar pago
                      </Button>
                    </div>
                  )}

                  {/* Formulario de pago */}
                  {showingPagoForm && (
                    <PagoForm
                      facturaId={factura.id}
                      total={factura.total}
                      montoAbonado={factura.montoAbonado || 0}
                      clienteId={factura.orden?.cliente?.id}
                      onClose={() => setShowPagoForm(null)}
                      onSuccess={() => {
                        setShowPagoForm(null)
                        mutate()
                      }}
                    />
                  )}

                  {/* Historial de pagos */}
                  {factura.origen !== "venta" && factura.pagos && factura.pagos.length > 0 && (
                    <div>
                      <Button
                        variant="ghost"
                        className="w-full justify-between"
                        onClick={() => toggleExpanded(factura.id)}
                      >
                        <span>Historial de pagos ({factura.pagos.length})</span>
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </Button>
                      {isExpanded && <PagosHistorial pagos={factura.pagos} />}
                    </div>
                  )}

                  {/* Acciones de admin */}
                  {isAdmin && factura.estadoPago !== "ANULADA" && (
                    <div className="flex flex-wrap gap-2 pt-3 border-t">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleVoidClick(factura)}
                      >
                        <Ban className="mr-2 h-4 w-4" />
                        Anular
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => handleDeleteClick(factura)}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        Eliminar
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </ListaAnimada>
      )}

      {/* Dialog de confirmación para eliminar */}
      <ConfirmDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        title="Eliminar remito"
        description={`¿Seguro que querés eliminar el remito ${selectedFactura?.numeroFactura}? Esta acción eliminará también todos los pagos asociados y no se puede deshacer.`}
        confirmText="Eliminar"
        cancelText="Cancelar"
        variant="danger"
        loading={actionLoading}
        onConfirm={handleDelete}
      />

      {/* Dialog de confirmación para anular */}
      <ConfirmDialog
        open={voidDialogOpen}
        onOpenChange={setVoidDialogOpen}
        title="Anular remito"
        description={`¿Seguro que querés anular el remito ${selectedFactura?.numeroFactura}? El remito quedará registrado como anulado pero no se eliminará del sistema.`}
        confirmText="Anular"
        cancelText="Cancelar"
        variant="warning"
        loading={actionLoading}
        onConfirm={handleVoid}
      />

      <GenerarFacturaModal
        open={showGenerarModal}
        onOpenChange={setShowGenerarModal}
        onSuccess={() => mutate()}
      />
    </div>
  )
}

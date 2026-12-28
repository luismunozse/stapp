"use client"

import { NotaCreditoAcciones } from "@/components/notas-credito/nota-credito-acciones"
import { useState, useEffect } from "react"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { useModal } from "@/contexts/modal-context"
import { useCurrency } from "@/contexts/currency-context"
import { PaymentStatusBadge } from "@/components/ui/badge"
import {
  ArrowLeft,
  FileText,
  Shield,
  ShoppingCart,
  User,
  Calendar,
  CreditCard,
  Package,
  XCircle,
  Download,
  Pencil,
  Plus,
  ChevronDown,
  ChevronUp,
  DollarSign,
  Banknote,
  ArrowRightLeft,
  Wallet,
  MoreHorizontal,
  RotateCcw,
  ListChecks,
} from "lucide-react"
import Link from "next/link"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { ErrorDeApi, leerApi } from "@/lib/pedir-api"
import { StatusBanner } from "@/components/ui/status-banner"
import { VentaEstadoBadge } from "@/components/ventas/venta-estado-badge"
import { WhatsAppDialog } from "@/components/ordenes/whatsapp-dialog"
import { VentaEditForm } from "@/components/ventas/venta-edit-form"
import { DevolucionForm } from "@/components/ventas/devolucion-form"
import { PagosHistorial } from "@/components/facturacion/pagos-historial"
import { CambiarMetodoDialog } from "@/components/caja/cambiar-metodo-dialog"
import { VentaPagoForm } from "@/components/ventas/venta-pago-form"
import { ComprobanteFiscalCard } from "@/components/ventas/comprobante-fiscal-card"
import { GarantiasVentaCard } from "@/components/ventas/garantias-venta-card"
import type { MetodoPagoVenta } from "@/lib/notifications/types"
import { descuentoGlobalDeVenta, esCobroEnEfectivo } from "@/lib/ventas/totales"
import { MobileSectionTabs, mobileSectionClass, type MobileSection } from "@/components/ui/mobile-section-tabs"
import { cn } from "@/lib/utils"
import { AppTitleSync } from "@/components/layout/app-title"

// Mobile/app sections of the sale detail (desktop shows everything at once)
type SeccionMovil = "resumen" | "cobro" | "productos"
const SECCIONES_MOVIL: MobileSection<SeccionMovil>[] = [
  { key: "resumen", label: "Resumen", icon: ListChecks },
  { key: "cobro", label: "Cobro", icon: DollarSign },
  { key: "productos", label: "Productos", icon: Package },
]

interface VentaItem {
  id: string
  inventarioId: string | null
  inventario?: { nombre: string; codigo: string } | null
  descripcion: string
  cantidad: number
  precioUnitario: number
  subtotal: number
  diasGarantia: number
  descuento: number
  tipoDescuento: "MONTO" | "PORCENTAJE"
  porcentajeDescuento: number
  ivaTasa?: number | null
}

interface Garantia {
  id: string
  numeroGarantia: string
  itemVentaId: string
  diasValidez: number
  fechaInicio: string
  fechaVencimiento: string
  estado: string
}

interface Pago {
  id: string
  monto: number
  metodoPago: string
  referencia?: string
  fecha: string
  observaciones?: string
  cuotas?: number | null
  recargoPorcentaje?: number | null
  montoOriginal?: number | null
  costoFinancieroPorcentaje?: number | null
  costoFinancieroMonto?: number | null
}

interface DevolucionItem {
  id: string
  itemVentaId: string
  inventarioId: string | null
  cantidad: number
  precioUnitario: number
  subtotal: number
  restaurarStock: boolean
}

interface Devolucion {
  id: string
  numeroDevolucion: string
  motivo: string
  tipo: string
  montoDevolucion: number
  montoAplicadoDeuda?: number
  montoReembolso?: number
  estado: string
  observaciones: string | null
  items: DevolucionItem[]
  createdAt: string
}

interface VentaDetail {
  id: string
  numeroVenta: number
  clienteId: string | null
  clienteNombre: string
  clienteTelefono: string | null
  vendedor: { id: string; nombre: string; email: string } | null
  items: VentaItem[]
  garantias: Garantia[]
  subtotal: number
  descuento: number
  tipoDescuento?: "MONTO" | "PORCENTAJE"
  porcentajeDescuento?: number
  ivaTasa?: number | null
  ivaRegimen?: string | null
  total: number
  montoAbonado: number
  /** total − cobrado − lo que las devoluciones descontaron del saldo */
  saldoPendiente?: number
  estadoPago: string
  metodoPago: string
  estado: string
  observaciones: string | null
  createdAt: string
  pagos: Pago[]
  devoluciones?: Devolucion[]
  facturaId: string | null
}

const metodoPagoLabels: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA: "Tarjeta",
  TARJETA_DEBITO: "Tarjeta de débito",
  TARJETA_CREDITO: "Tarjeta de crédito",
  MERCADOPAGO: "MercadoPago",
  CUENTA_CORRIENTE: "Cuenta corriente",
  OTRO: "Otro",
}

interface VentaDetailProps {
  ventaId: string
}

interface Organization {
  id: string
  slug: string
  nombre: string
}

export function VentaDetail({ ventaId }: VentaDetailProps) {
  const router = useRouter()
  const { data: session } = useSession()
  const isAdmin = session?.user?.role === "ADMIN"
  const { formatPrice, formatDate } = useCurrency()
  const { confirm, showError, showSuccess } = useModal()
  const [venta, setVenta] = useState<VentaDetail | null>(null)
  const [organization, setOrganization] = useState<Organization | null>(null)
  const [loading, setLoading] = useState(true)
  const [anulando, setAnulando] = useState(false)
  const [generandoFactura, setGenerandoFactura] = useState(false)
  const [showEditModal, setShowEditModal] = useState(false)
  const [showDevolucionModal, setShowDevolucionModal] = useState(false)
  const [showPagoForm, setShowPagoForm] = useState(false)
  const [fallo, setFallo] = useState<unknown>(null)
  const [expandedPagos, setExpandedPagos] = useState(false)
  const [pagoACorregir, setPagoACorregir] = useState<Pago | null>(null)
  const [seccionMovil, setSeccionMovil] = useState<SeccionMovil>("resumen")
  const soloEnMovil = (seccion: SeccionMovil) => mobileSectionClass(seccionMovil, seccion)

  const fetchOrganization = async () => {
    try {
      const res = await fetch("/api/auth/user-organization")
      if (res.ok) {
        const data = await res.json()
        setOrganization(data.organization)
      }
    } catch (error) {
      console.error("Error fetching organization:", error)
    }
  }

  const fetchVenta = async () => {
    try {
      setVenta(await leerApi(`/api/ventas/${ventaId}`))
      setFallo(null)
    } catch (error) {
      if (error instanceof ErrorDeApi && error.status === 404) {
        router.push("/ventas")
        return
      }
      console.error("Error:", error)
      setFallo(error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchVenta()
    fetchOrganization()
  }, [ventaId])

  const handleAnular = async () => {
    if (!venta) return

    const confirmed = await confirm({
      title: "Anular venta",
      description: `¿Estás seguro de anular la venta V${String(venta.numeroVenta).padStart(4, "0")}? El stock será restaurado automáticamente.`,
      confirmText: "Anular",
      cancelText: "Cancelar",
      variant: "danger",
    })

    if (!confirmed) return

    setAnulando(true)
    try {
      const res = await fetch(`/api/ventas/${ventaId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: "ANULADA" }),
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al anular la venta")
        return
      }

      await showSuccess("Venta anulada correctamente")
      fetchVenta()
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al anular la venta")
    } finally {
      setAnulando(false)
    }
  }

  const handleGenerarFactura = async () => {
    if (!venta) return
    setGenerandoFactura(true)
    try {
      const res = await fetch("/api/facturacion/generar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ventaId: venta.id }),
      })
      if (!res.ok) {
        const data = await res.json()
        await showError(data.error || "Error al generar el remito")
        return
      }
      await showSuccess("Remito generado correctamente")
      fetchVenta()
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al generar el remito")
    } finally {
      setGenerandoFactura(false)
    }
  }

  const getGarantiaForItem = (itemId: string) => {
    return venta?.garantias.find((g) => g.itemVentaId === itemId)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-muted-foreground">Cargando venta...</div>
      </div>
    )
  }

  if (!venta && fallo) {
    return <ErrorDeCarga que="la venta" error={fallo} onReintentar={() => { setLoading(true); void fetchVenta() }} />
  }

  if (!venta) {
    return (
      <>
        <EmptyState icon={ShoppingCart} title="Venta no encontrada" variant="error" />
        <Button asChild variant="link">
          <Link href="/ventas">Volver a ventas</Link>
        </Button>
      </>
    )
  }

  // Lo que el cliente todavía debe (las devoluciones pueden haber descontado
  // parte del saldo); sin el campo, el cálculo de siempre.
  const saldoPendiente = venta.saldoPendiente ?? Math.max(venta.total - (venta.montoAbonado || 0), 0)

  return (
    <div className="space-y-4 sm:space-y-6">
      {!!fallo && <ErrorDeCarga que="la venta" error={fallo} conDatos onReintentar={() => void fetchVenta()} />}

      {/* Header */}
      <div className="flex items-center gap-3">
        {/* Phones: back arrow + sale number live in the app bar */}
        <AppTitleSync title={`Venta V${String(venta.numeroVenta).padStart(4, "0")}`} backHref="/ventas" />
        <IconButton label="Volver" variant="ghost" className="shrink-0 max-lg:hidden" onClick={() => router.back()}>
          <ArrowLeft className="h-5 w-5" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold max-lg:sr-only sm:text-2xl">
              Venta V{String(venta.numeroVenta).padStart(4, "0")}
            </h1>
            <VentaEstadoBadge estado={venta.estado} />
          </div>
          <p className="text-sm text-muted-foreground">
            {formatDate(venta.createdAt)} - {metodoPagoLabels[venta.metodoPago]}
          </p>
        </div>
      </div>

      {/* Action buttons. Mobile/app: one swipeable row instead of several wrapped rows */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:pb-0">
        {venta.clienteTelefono && (
          <WhatsAppDialog
            context={{
              organizationId: organization?.id || "",
              organizationName: organization?.nombre || "",
              organizationSlug: organization?.slug,
              cliente: {
                id: venta.clienteId || "",
                nombre: venta.clienteNombre,
                telefono: venta.clienteTelefono,
              },
              venta: {
                id: venta.id,
                numeroVenta: venta.numeroVenta,
                total: venta.total,
                metodoPago: venta.metodoPago as MetodoPagoVenta,
                estado: venta.estado as "COMPLETADA" | "ANULADA",
                items: venta.items.map((item) => ({
                  descripcion: item.descripcion,
                  cantidad: item.cantidad,
                  diasGarantia: item.diasGarantia,
                })),
                // Una garantia ANULADA se retiro al devolverse el producto: su
                // certificado ya no se emite (410), asi que ofrecer el link solo
                // le manda al cliente una descarga muerta.
                garantias: venta.garantias.filter((g) => g.estado !== "ANULADA").map((g) => ({
                  id: g.id,
                  numeroGarantia: g.numeroGarantia,
                  diasValidez: g.diasValidez,
                  fechaVencimiento: new Date(g.fechaVencimiento),
                })),
              },
            }}
          />
        )}
        <Button
          variant="outline"
          onClick={() => window.open(`/api/ventas/${ventaId}/pdf`, "_blank")}
        >
          <Download className="mr-2 h-4 w-4" />
          Comprobante
        </Button>
        {venta.estado === "COMPLETADA" && (
          <>
            {/* El remito de una venta lo genera cualquiera que vende (la API
                solo le deja tocar sus propias ventas, que son las que ve acá). */}
            {!venta.facturaId ? (
              <Button
                variant="outline"
                onClick={handleGenerarFactura}
                disabled={generandoFactura}
              >
                <FileText className="mr-2 h-4 w-4" />
                {generandoFactura ? "Generando..." : "Generar remito"}
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => window.open(`/api/facturacion/${venta.facturaId}/pdf`, "_blank")}
              >
                <FileText className="mr-2 h-4 w-4" />
                Remito
              </Button>
            )}
            {isAdmin && (
              <Button
                variant="outline"
                onClick={() => setShowEditModal(true)}
              >
                <Pencil className="mr-2 h-4 w-4" />
                Editar
              </Button>
            )}
            {/* Devolución, anulación y cobro son solo de ADMIN en la API:
                mostrarlos a otros roles terminaba en un 403. */}
            {isAdmin && (
              <>
                <Button
                  variant="outline"
                  onClick={() => setShowDevolucionModal(true)}
                >
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Devolución
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleAnular}
                  disabled={anulando}
                >
                  <XCircle className="mr-2 h-4 w-4" />
                  {anulando ? "Anulando..." : "Anular"}
                </Button>
              </>
            )}
          </>
        )}
      </div>

      {/* Modal de edición */}
      {venta && (
        <VentaEditForm
          open={showEditModal}
          onOpenChange={setShowEditModal}
          venta={{
            id: venta.id,
            numeroVenta: venta.numeroVenta,
            clienteId: venta.clienteId,
            clienteNombre: venta.clienteNombre,
            clienteTelefono: venta.clienteTelefono,
            items: venta.items.map(item => ({
              id: item.id,
              inventarioId: item.inventarioId,
              descripcion: item.descripcion,
              cantidad: item.cantidad,
              precioUnitario: item.precioUnitario,
              diasGarantia: item.diasGarantia,
              descuento: item.descuento,
              tipoDescuento: item.tipoDescuento,
              porcentajeDescuento: item.porcentajeDescuento,
              ivaTasa: item.ivaTasa ?? null,
            })),
            ivaTasa: venta.ivaTasa ?? null,
            // venta.descuento es el total de descuentos (líneas + global):
            // el formulario recibe solo el global para no descontar dos veces.
            descuentoGlobal: descuentoGlobalDeVenta({
              ...venta,
              items: venta.items.map((i) => ({ ...i, ivaTasa: i.ivaTasa ?? undefined })),
            }),
            observaciones: venta.observaciones,
            montoAbonado: venta.montoAbonado || 0,
            cobroEnEfectivo: esCobroEnEfectivo(
              venta.pagos.map((p) => ({ metodo: p.metodoPago, monto: p.monto }))
            ),
          }}
          onSuccess={() => {
            fetchVenta()
          }}
        />
      )}

      {/* Modal de devolución */}
      {venta && (
        <DevolucionForm
          open={showDevolucionModal}
          onOpenChange={setShowDevolucionModal}
          venta={{
            id: venta.id,
            numeroVenta: venta.numeroVenta,
            total: venta.total,
            ivaRegimen: venta.ivaRegimen,
            ivaTasa: venta.ivaTasa,
            clienteId: venta.clienteId,
            saldoPendiente,
            pagos: venta.pagos,
            devoluciones: (venta.devoluciones || []).map((d) => ({
              montoDevolucion: d.montoDevolucion,
              items: d.items.map((i) => ({ itemVentaId: i.itemVentaId, cantidad: i.cantidad })),
            })),
            items: venta.items.map(item => ({
              id: item.id,
              inventarioId: item.inventarioId,
              descripcion: item.descripcion,
              cantidad: item.cantidad,
              precioUnitario: item.precioUnitario,
              descuento: item.descuento,
              tipoDescuento: item.tipoDescuento,
              porcentajeDescuento: item.porcentajeDescuento,
              ivaTasa: item.ivaTasa,
            })),
          }}
          onSuccess={() => fetchVenta()}
        />
      )}

      {/* Mobile/app: section switcher */}
      <MobileSectionTabs
        label="Secciones de la venta"
        value={seccionMovil}
        onChange={setSeccionMovil}
        sections={SECCIONES_MOVIL.map((s) => ({
          ...s,
          alert: s.key === "cobro" && saldoPendiente > 0 && venta.estado !== "ANULADA",
        }))}
      />

      {/* Mobile: client, seller and total in one compact card */}
      <Card className={cn("sm:hidden", soloEnMovil("resumen"))}>
        <CardContent className="space-y-1 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <User className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{venta.clienteNombre}</span>
              </div>
              {venta.clienteTelefono && (
                <div className="pl-5 text-xs text-muted-foreground">{venta.clienteTelefono}</div>
              )}
            </div>
            <div className="shrink-0 text-lg font-bold text-primary tabular-nums">{formatPrice(venta.total)}</div>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="truncate">Vendedor: {venta.vendedor?.nombre || "N/A"}</span>
            {venta.descuento > 0 && (
              <span className="shrink-0">Descuento: {formatPrice(venta.descuento)}</span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Grid de información (sm+; phones get the compact card above) */}
      <div className={cn("max-sm:hidden", soloEnMovil("resumen"))}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {/* Cliente */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <User className="h-4 w-4" />
              Cliente
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="font-medium">{venta.clienteNombre}</div>
            {venta.clienteTelefono && (
              <div className="text-sm text-muted-foreground">{venta.clienteTelefono}</div>
            )}
          </CardContent>
        </Card>

        {/* Vendedor */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <User className="h-4 w-4" />
              Vendedor
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="font-medium">{venta.vendedor?.nombre || "N/A"}</div>
            {venta.vendedor?.email && (
              <div className="text-sm text-muted-foreground">{venta.vendedor.email}</div>
            )}
          </CardContent>
        </Card>

        {/* Total */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="h-4 w-4" />
              Total
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-primary">
              {formatPrice(venta.total)}
            </div>
            {venta.descuento > 0 && (
              <div className="text-sm text-muted-foreground">
                Descuento: {formatPrice(venta.descuento)}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      </div>

      {/* Factura electrónica (ARCA): solo ADMIN; el bloque se oculta solo si no aplica */}
      {isAdmin && (
        <div className={cn("empty:hidden", soloEnMovil("resumen"))}>
        <ComprobanteFiscalCard
          ventaId={ventaId}
          estadoVenta={venta.estado}
          tieneDevoluciones={(venta.devoluciones?.length ?? 0) > 0}
          clienteNombre={venta.clienteNombre}
          total={venta.total}
        />
        </div>
      )}

      {/* Sección de Pagos */}
      <Card className={soloEnMovil("cobro")}>
        <CardHeader className="max-sm:p-4 max-sm:pb-3">
          <div className="flex items-start justify-between">
            <CardTitle className="flex items-center gap-2">
              <DollarSign className="h-5 w-5" />
              Pagos
            </CardTitle>
            <PaymentStatusBadge status={venta.estadoPago} showIcon />
          </div>
        </CardHeader>
        <CardContent className="space-y-3 max-sm:px-4 max-sm:pb-4 sm:space-y-4">
          {/* Resumen financiero */}
          {(() => {
            const totalCostoFinanciero = (venta.pagos || []).reduce(
              (sum: number, p: Pago) => sum + (p.costoFinancieroMonto || 0), 0
            )
            return (
              <>
                <div className="grid grid-cols-3 gap-2 sm:gap-4 p-3 bg-muted rounded-lg">
                  <div>
                    <div className="text-xs text-muted-foreground">Total</div>
                    <div className="font-bold text-base sm:text-lg">{formatPrice(venta.total)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Abonado</div>
                    <div className="font-medium text-base sm:text-lg text-success-text">
                      {formatPrice(venta.montoAbonado || 0)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Pendiente</div>
                    <div className={cn("font-medium text-base sm:text-lg", saldoPendiente > 0 && "text-destructive-text")}>
                      {formatPrice(saldoPendiente)}
                    </div>
                  </div>
                </div>
                {totalCostoFinanciero > 0 && (
                  <div className="flex items-center justify-between p-2 bg-destructive/10 border border-destructive/25 rounded-lg text-sm">
                    <span className="text-muted-foreground">Costo terminales:</span>
                    <span className="text-destructive-text font-medium">-{formatPrice(totalCostoFinanciero)}</span>
                    <span className="text-muted-foreground">Ingreso real:</span>
                    <span className="font-bold">{formatPrice((venta.montoAbonado || 0) - totalCostoFinanciero)}</span>
                  </div>
                )}
              </>
            )
          })()}

          {/* Botón registrar pago si hay pendiente */}
          {saldoPendiente > 0 && venta.estadoPago !== "ANULADA" && venta.estado !== "ANULADA" && (
            <div className="flex flex-row items-center justify-between gap-3 p-3 border border-dashed rounded-lg">
              <div className="min-w-0">
                <div className="text-sm text-muted-foreground">Pendiente de pago</div>
                <div className="text-lg font-bold text-destructive-text sm:text-xl">
                  {formatPrice(saldoPendiente)}
                </div>
              </div>
              {isAdmin && (
                <Button
                  onClick={() => setShowPagoForm(!showPagoForm)}
                  variant={showPagoForm ? "outline" : "default"}
                  className="shrink-0"
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Registrar pago
                </Button>
              )}
            </div>
          )}

          {/* Formulario de pago */}
          {showPagoForm && isAdmin && (
            <VentaPagoForm
              ventaId={venta.id}
              total={venta.total}
              montoAbonado={venta.montoAbonado || 0}
              pendiente={saldoPendiente}
              clienteId={venta.clienteId}
              onClose={() => setShowPagoForm(false)}
              onSuccess={() => {
                setShowPagoForm(false)
                fetchVenta()
              }}
            />
          )}

          {/* Historial de pagos */}
          {venta.pagos && venta.pagos.length > 0 && (
            <div>
              <Button
                variant="ghost"
                className="w-full justify-between"
                onClick={() => setExpandedPagos(!expandedPagos)}
              >
                <span>Historial de pagos ({venta.pagos.length})</span>
                {expandedPagos ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </Button>
              {expandedPagos && (
                <PagosHistorial
                  pagos={venta.pagos}
                  // Misma corrección que en Caja. El servidor decide igual.
                  onCorregir={
                    isAdmin && venta.estado !== "ANULADA"
                      ? (pago) => setPagoACorregir(venta.pagos.find((p) => p.id === pago.id) ?? null)
                      : undefined
                  }
                />
              )}
              <CambiarMetodoDialog
                movimiento={
                  pagoACorregir && {
                    id: pagoACorregir.id,
                    fuente: "pagos_venta",
                    metodoPago: pagoACorregir.metodoPago,
                    monto: pagoACorregir.monto,
                    descripcion: `Venta V${String(venta.numeroVenta).padStart(4, "0")}`,
                    costoFinancieroPorcentaje: pagoACorregir.costoFinancieroPorcentaje ?? null,
                    numeroReferencia: pagoACorregir.referencia ?? null,
                    observaciones: pagoACorregir.observaciones ?? null,
                  }
                }
                onOpenChange={(open) => { if (!open) setPagoACorregir(null) }}
                onSuccess={() => fetchVenta()}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Items */}
      <Card className={soloEnMovil("productos")}>
        <CardHeader className="pb-2 max-sm:p-4 max-sm:pb-2 sm:pb-6">
          <CardTitle className="flex items-center gap-2 text-lg sm:text-2xl">
            <Package className="h-5 w-5" />
            Productos ({venta.items.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="max-sm:px-4 max-sm:pb-4">
          {/* Vista mobile - Cards */}
          <div className="space-y-2 sm:hidden">
            {venta.items.map((item) => {
              const garantia = getGarantiaForItem(item.id)
              return (
                <div key={item.id} className="rounded-lg border bg-muted/30 p-2.5">
                  {/* Row 1: description  |  subtotal */}
                  <div className="flex items-start justify-between gap-2 text-sm">
                    <div className="min-w-0 flex-1 font-medium">{item.descripcion}</div>
                    <span className="shrink-0 font-medium tabular-nums">{formatPrice(item.subtotal)}</span>
                  </div>
                  {/* Row 2: qty × price · code · warranty  |  certificate */}
                  <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="min-w-0 truncate">
                      {item.cantidad} x {formatPrice(item.precioUnitario)}
                      {item.inventario && ` · ${item.inventario.codigo}`}
                      {item.diasGarantia > 0 && (
                        <span className="text-success-text"> · {item.diasGarantia}d garantía</span>
                      )}
                    </span>
                    {garantia && garantia.estado !== "ANULADA" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="-my-1 -mr-1.5 h-8 shrink-0 px-2 text-xs"
                        onClick={() =>
                          window.open(
                            `/api/ventas/${ventaId}/garantia/${garantia.id}/pdf`,
                            "_blank"
                          )
                        }
                      >
                        <Shield className="mr-1 h-3.5 w-3.5" />
                        Certificado
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
            {/* Totales mobile */}
            <div className="rounded-lg border bg-muted/50 p-3">
              <div className="flex justify-between text-sm">
                <span>Subtotal:</span>
                <span>{formatPrice(venta.subtotal)}</span>
              </div>
              {venta.descuento > 0 && (
                <div className="flex justify-between text-sm text-destructive-text">
                  <span>Descuento:</span>
                  <span>-{formatPrice(venta.descuento)}</span>
                </div>
              )}
              <div className="mt-2 flex justify-between border-t pt-2 text-lg font-bold">
                <span>Total:</span>
                <span className="text-primary">{formatPrice(venta.total)}</span>
              </div>
            </div>
          </div>

          {/* Vista desktop - Tabla */}
          <div className="hidden sm:block">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b text-left text-sm text-muted-foreground">
                    <th className="pb-2">Producto</th>
                    <th className="pb-2 text-center">Cantidad</th>
                    <th className="pb-2 text-right">Precio unit.</th>
                    <th className="pb-2 text-right">Subtotal</th>
                    <th className="pb-2 text-center">Garantía</th>
                    <th className="pb-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {venta.items.map((item) => {
                    const garantia = getGarantiaForItem(item.id)
                    return (
                      <tr key={item.id} className="border-b last:border-0">
                        <td className="py-3">
                          <div className="font-medium">{item.descripcion}</div>
                          {item.inventario && (
                            <div className="text-xs text-muted-foreground">
                              Código: {item.inventario.codigo}
                            </div>
                          )}
                        </td>
                        <td className="py-3 text-center">{item.cantidad}</td>
                        <td className="py-3 text-right">{formatPrice(item.precioUnitario)}</td>
                        <td className="py-3 text-right font-medium">{formatPrice(item.subtotal)}</td>
                        <td className="py-3 text-center">
                          {item.diasGarantia > 0 ? (
                            <Badge variant="outline" className="text-success-text">
                              {item.diasGarantia} días
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </td>
                        <td className="py-3 text-right">
                          {garantia && garantia.estado !== "ANULADA" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                window.open(
                                  `/api/ventas/${ventaId}/garantia/${garantia.id}/pdf`,
                                  "_blank"
                                )
                              }
                            >
                              <Shield className="mr-1 h-4 w-4" />
                              Certificado
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t">
                    <td colSpan={3} className="py-3 text-right font-medium">
                      Subtotal:
                    </td>
                    <td className="py-3 text-right">{formatPrice(venta.subtotal)}</td>
                    <td colSpan={2}></td>
                  </tr>
                  {venta.descuento > 0 && (
                    <tr>
                      <td colSpan={3} className="py-1 text-right text-destructive-text">
                        Descuento:
                      </td>
                      <td className="py-1 text-right text-destructive-text">
                        -{formatPrice(venta.descuento)}
                      </td>
                      <td colSpan={2}></td>
                    </tr>
                  )}
                  <tr className="bg-muted/50">
                    <td colSpan={3} className="py-3 text-right text-lg font-bold">
                      Total:
                    </td>
                    <td className="py-3 text-right text-lg font-bold text-primary">
                      {formatPrice(venta.total)}
                    </td>
                    <td colSpan={2}></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Garantías: estado derivado y reclamos por línea */}
      <div className={cn("empty:hidden", soloEnMovil("productos"))}>
        <GarantiasVentaCard ventaId={ventaId} garantias={venta.garantias} items={venta.items} isAdmin={isAdmin} />
      </div>

      {/* Notas de crédito (devoluciones de la venta) */}
      {venta.devoluciones && venta.devoluciones.length > 0 && (
        <Card className={soloEnMovil("cobro")}>
          <CardHeader className="max-sm:p-4 max-sm:pb-3">
            <CardTitle className="flex items-center gap-2">
              <RotateCcw className="h-5 w-5" />
              Notas de crédito ({venta.devoluciones.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="max-sm:px-4 max-sm:pb-4">
            <div className="space-y-3 sm:space-y-4">
              {venta.devoluciones.map((dev) => (
                <div
                  key={dev.id}
                  className="rounded-lg border p-3 space-y-2 sm:p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium">{dev.numeroDevolucion}</span>
                      <Badge variant={dev.tipo === "TOTAL" ? "destructive" : "secondary"}>
                        {dev.tipo}
                      </Badge>
                      <Badge variant={dev.estado === "COMPLETADA" ? "success" : "outline"}>
                        {dev.estado}
                      </Badge>
                    </div>
                    <div className="font-bold text-destructive-text">
                      -{formatPrice(dev.montoDevolucion)}
                    </div>
                  </div>
                  <div className="text-sm text-muted-foreground">
                    <span className="font-medium">Motivo:</span> {dev.motivo}
                  </div>
                  {dev.observaciones && (
                    <div className="text-sm text-muted-foreground">
                      {dev.observaciones}
                    </div>
                  )}
                  {(dev.montoAplicadoDeuda ?? 0) > 0 && (
                    <div className="text-sm text-muted-foreground">
                      Descontado del saldo pendiente: {formatPrice(dev.montoAplicadoDeuda ?? 0)}
                      {" · "}Reembolsado: {formatPrice(dev.montoReembolso ?? 0)}
                    </div>
                  )}
                  <div className="text-xs text-muted-foreground">
                    {formatDate(dev.createdAt)} — {dev.items.length === 1 ? "1 producto devuelto" : `${dev.items.length} productos devueltos`}
                  </div>
                  <NotaCreditoAcciones id={dev.id} />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Observaciones */}
      {venta.observaciones && (
        <Card className={soloEnMovil("resumen")}>
          <CardHeader className="max-sm:p-4 max-sm:pb-2">
            <CardTitle className="text-base">Observaciones</CardTitle>
          </CardHeader>
          <CardContent className="max-sm:px-4 max-sm:pb-4">
            <p className="text-muted-foreground">{venta.observaciones}</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

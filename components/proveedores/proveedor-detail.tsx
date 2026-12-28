"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { StatusPill } from "@/components/ui/status-pill"
import { estadoBadge } from "@/components/ordenes-compra/estado-badge"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ArrowLeft,
  Edit,
  Trash2,
  Phone,
  Mail,
  MapPin,
  Globe,
  ExternalLink,
  Package,
  ShoppingCart,
  DollarSign,
  Calendar,
  Plus,
  AlertTriangle,
  AlertCircle,
  Calculator,
  FileSpreadsheet,
  TrendingDown,
  TrendingUp,
  ArrowLeftRight,
  Star,
  Truck,
} from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { FieldSectionLabel } from "@/components/ui/field-section-label"
import { ProveedorContactosTab } from "./proveedor-contactos-tab"
import { ProveedorAdjuntosTab } from "./proveedor-adjuntos-tab"
import { ProveedorCatalogoTab } from "./proveedor-catalogo-tab"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { ContactRow } from "./contact-row"
import { ProveedorForm } from "./proveedor-form"
import { useModal } from "@/contexts/modal-context"
import { useCurrency } from "@/contexts/currency-context"
import { getTaxIdLabel } from "@/lib/countries"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { ErrorDeApi, leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"
import { cuantos } from "@/lib/ordenes/cuantos"

interface Proveedor {
  id: string
  nombre: string
  telefono?: string | null
  whatsapp?: string | null
  email?: string | null
  direccion?: string | null
  website?: string | null
  notas?: string | null
  activo: boolean
  razonSocial?: string | null
  cuit?: string | null
  condicionIva?: string | null
  ingresosBrutos?: string | null
  condicionPago?: string | null
  diasPago?: number | null
  leadTimeDias?: number | null
  pedidoMinimo?: number | null
  rating?: number | null
  tags?: string[] | null
  logoUrl?: string | null
  createdAt: string
  updatedAt: string
}

const CONDICION_IVA_LABEL: Record<string, string> = {
  RESPONSABLE_INSCRIPTO: "Responsable Inscripto",
  MONOTRIBUTO: "Monotributo",
  EXENTO: "Exento",
  NO_RESPONSABLE: "No Responsable",
  CONSUMIDOR_FINAL: "Consumidor Final",
}

const CONDICION_PAGO_LABEL: Record<string, string> = {
  CONTADO: "Contado",
  CTA_CTE: "Cuenta corriente",
  TRANSFERENCIA: "Transferencia",
  CHEQUE: "Cheque",
  OTRO: "Otro",
}

function pagoLabel(p?: Proveedor | null): string {
  if (!p?.condicionPago) return "—"
  const base = CONDICION_PAGO_LABEL[p.condicionPago] || p.condicionPago
  if (p.diasPago != null && p.diasPago > 0) return `${base} · ${cuantos(p.diasPago, "día", "días")}`
  return base
}

interface Stats {
  productosCount: number
  /** null cuando el rol no puede ver costos de compra (hasInventarioAccess). */
  valorCostoStock: number | null
  valorVentaStock: number
  itemsSinStock: number
  itemsBajoStock: number
  ordenesCount: number
  ordenesAbiertas: number
  /** null cuando el rol no puede ver costos de compra (hasInventarioAccess):
   *  es lo que la organización le pagó a este proveedor. */
  totalComprado: number | null
  ultimaCompra: string | null
}

interface InventarioItem {
  id: string
  codigo: string
  nombre: string
  stock: number
  precioCompra?: number | null
  precioVenta?: number | null
  stockMinimo?: number | null
}

interface OrdenCompra {
  id: string
  numeroOC: string
  estado: string
  fechaEmision: string
  fechaRecepcionEsperada?: string | null
  total: number
}

interface ComparativaItem {
  codigo: string
  nombre: string
  mine: {
    itemId: string
    precioCompra: number | null
    precioVenta: number | null
    stock: number
  } | null
  others: Array<{
    proveedorId: string
    proveedorNombre: string
    itemId: string
    precioCompra: number | null
    precioVenta: number | null
    stock: number
  }>
  minPrecioCompra: number | null
  mineIsCheapest: boolean
}


function formatDate(iso: string | null | undefined, timezone: string) {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: timezone })
}

export function ProveedorDetail({ proveedorId }: { proveedorId: string }) {
  const router = useRouter()
  const { confirm } = useModal()
  const { formatPrice, timezone, pais } = useCurrency()
  const [editing, setEditing] = useState(false)

  const { data: proveedor, error: errorProv, mutate: mutateProv, isLoading } = useSWR<Proveedor>(
    `/api/proveedores/${proveedorId}`,
    leerApi,
    { revalidateOnFocus: false }
  )
  const { data: stats, mutate: mutateStats } = useSWR<Stats>(
    `/api/proveedores/${proveedorId}/stats`,
    leerApi,
    { revalidateOnFocus: false }
  )
  const { data: inventarioResp, error: errorInventario, mutate: mutateInventario } = useSWR<{ data: InventarioItem[] } | InventarioItem[]>(
    `/api/inventario?proveedorId=${proveedorId}&limit=100`,
    leerApi,
    { revalidateOnFocus: false }
  )
  const inventario: InventarioItem[] = Array.isArray(inventarioResp)
    ? inventarioResp
    : inventarioResp?.data || []

  const { data: ocResp, error: errorOrdenes, mutate: mutateOrdenes } = useSWR<{ data: OrdenCompra[] }>(
    `/api/ordenes-compra?proveedorId=${proveedorId}&limit=20`,
    leerApi,
    { revalidateOnFocus: false }
  )
  const ordenes: OrdenCompra[] = ocResp?.data || []

  const { data: comparativaResp, error: errorComparativa, mutate: mutateComparativa } = useSWR<{ items: ComparativaItem[] }>(
    `/api/proveedores/${proveedorId}/comparativa`,
    leerApi,
    { revalidateOnFocus: false }
  )
  const comparativa: ComparativaItem[] = comparativaResp?.items || []
  const cheaperCount = comparativa.filter((c) => c.mine != null && !c.mineIsCheapest && c.minPrecioCompra != null && c.mine.precioCompra != null).length
  const cheapestCount = comparativa.filter((c) => c.mineIsCheapest).length

  const eliminar = async (forzar: boolean) => {
    try {
      await pedirApi(
        `/api/proveedores/${proveedorId}${forzar ? "?force=1" : ""}`,
        { method: "DELETE" },
        "No se pudo eliminar el proveedor."
      )
      router.push("/proveedores")
    } catch (err) {
      // Los contadores de la pantalla estaban viejos o no habían cargado: se muestran los del
      // servidor y, al reintentar, el aviso ya habla de lo que se va a desvincular.
      if (err instanceof ErrorDeApi && err.status === 409) {
        toast.error("No se eliminó: tiene productos u órdenes de compra asociados", {
          description: `Productos: ${Number(err.datos.productos) || 0}. Órdenes de compra: ${Number(err.datos.ordenes) || 0}. Si querés eliminarlo igual, probá de nuevo.`,
        })
        mutateStats()
        return
      }
      toast.error(mensajeDeError(err, "No se pudo eliminar el proveedor."))
    }
  }

  const handleDelete = async () => {
    if (!proveedor) return
    const refs = (stats?.productosCount || 0) + (stats?.ordenesCount || 0)
    if (refs > 0) {
      const okForce = await confirm({
        title: "Eliminar permanentemente",
        description: `Este proveedor tiene ${cuantos(stats?.productosCount || 0, "producto", "productos")} y ${cuantos(stats?.ordenesCount || 0, "orden asociada", "órdenes asociadas")}. Al eliminarlo se desvincularán (no se borran). ¿Continuar?`,
        confirmText: "Eliminar igualmente",
        variant: "danger",
      })
      if (!okForce) return
      await eliminar(true)
      return
    }
    const ok = await confirm({
      title: "Eliminar proveedor",
      description: "¿Eliminar este proveedor? Esta acción no se puede deshacer.",
      confirmText: "Eliminar",
      variant: "danger",
    })
    if (!ok) return
    await eliminar(false)
  }

  const handleToggleActivo = async () => {
    if (!proveedor) return
    try {
      await pedirApi(
        `/api/proveedores/${proveedorId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ activo: !proveedor.activo }),
        },
        "No se pudo cambiar el estado del proveedor."
      )
    } catch (err) {
      toast.error(mensajeDeError(err, "No se pudo cambiar el estado del proveedor."))
    }
    mutateProv()
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    )
  }

  if (!proveedor && errorProv && errorProv.status !== 404) {
    return <ErrorDeCarga que="el proveedor" error={errorProv} onReintentar={() => mutateProv()} />
  }

  if (!proveedor) {
    return (
      <EmptyState
        variant="error"
        icon={AlertCircle}
        title="Proveedor no encontrado"
        description="El proveedor que buscás no existe o fue eliminado."
      />
    )
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="ghost" size="icon" asChild>
            <Link href="/proveedores" aria-label="Volver a proveedores"><ArrowLeft className="h-4 w-4" /></Link>
          </Button>
          <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-md border bg-muted/30 flex items-center justify-center overflow-hidden shrink-0">
            {proveedor.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={proveedor.logoUrl} alt={proveedor.nombre} className="h-full w-full object-contain" />
            ) : (
              <Package className="h-5 w-5 text-muted-foreground" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold truncate">{proveedor.nombre}</h1>
              {!proveedor.activo && <Badge variant="secondary">Inactivo</Badge>}
              {proveedor.rating != null && (
                <span className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Star
                      key={n}
                      className={`h-4 w-4 ${n <= proveedor.rating! ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/30"}`}
                    />
                  ))}
                </span>
              )}
            </div>
            {proveedor.tags && proveedor.tags.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {proveedor.tags.map((t) => (
                  <Badge key={t} variant="outline" className="text-xs">{t}</Badge>
                ))}
              </div>
            )}
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">
              Alta: {formatDate(proveedor.createdAt, timezone)}
            </p>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" asChild>
            <Link href={`/ordenes-compra?nueva=1&proveedorId=${proveedorId}`}>
              <ShoppingCart className="h-4 w-4 mr-2" />Nueva OC
            </Link>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Edit className="h-4 w-4 mr-2" />Editar
          </Button>
          <Button variant="outline" size="sm" onClick={handleToggleActivo}>
            {proveedor.activo ? "Archivar" : "Reactivar"}
          </Button>
          <Button variant="outline" size="sm" onClick={handleDelete}>
            <Trash2 className="h-4 w-4 mr-2 text-destructive-text" />Eliminar
          </Button>
        </div>
      </div>

      {editing && (
        <ProveedorForm
          proveedor={proveedor}
          onClose={() => setEditing(false)}
          onSuccess={() => {
            setEditing(false)
            mutateProv()
          }}
        />
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          icon={<Package className="h-4 w-4" />}
          label="Productos"
          value={stats?.productosCount.toLocaleString("es-AR") ?? "—"}
          sub={
            stats && (stats.itemsSinStock > 0 || stats.itemsBajoStock > 0) ? (
              <span className="flex items-center gap-1 text-warning-text text-xs">
                <AlertTriangle className="h-3 w-3" />
                {stats.itemsSinStock > 0 && `${stats.itemsSinStock} sin stock`}
                {stats.itemsSinStock > 0 && stats.itemsBajoStock > 0 && " · "}
                {stats.itemsBajoStock > 0 && `${stats.itemsBajoStock} bajo stock`}
              </span>
            ) : null
          }
        />
        {/* Se oculta la tarjeta entera cuando el rol no puede ver costos de
            compra. Mientras carga (stats undefined) se mantiene con "—" para
            no saltar el layout. */}
        {(!stats || stats.totalComprado !== null) && (
          <KpiCard
            icon={<DollarSign className="h-4 w-4" />}
            label="Total comprado"
            value={stats ? formatPrice(stats.totalComprado!) : "—"}
          />
        )}
        <KpiCard
          icon={<ShoppingCart className="h-4 w-4" />}
          label="Órdenes de compra"
          value={stats?.ordenesCount.toLocaleString("es-AR") ?? "—"}
          sub={stats && stats.ordenesAbiertas > 0 ? `${stats.ordenesAbiertas} abiertas` : null}
        />
        <KpiCard
          icon={<Calendar className="h-4 w-4" />}
          label="Última compra"
          value={stats?.ultimaCompra ? formatDate(stats.ultimaCompra, timezone) : "—"}
        />
      </div>

      {/* Tabs */}
      <Tabs defaultValue="info">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="info">Información</TabsTrigger>
          <TabsTrigger value="contactos">Contactos</TabsTrigger>
          <TabsTrigger value="productos">Productos{stats && ` (${stats.productosCount})`}</TabsTrigger>
          <TabsTrigger value="catalogo">Catálogo</TabsTrigger>
          <TabsTrigger value="ordenes">Órdenes{stats && ` (${stats.ordenesCount})`}</TabsTrigger>
          <TabsTrigger value="adjuntos">Adjuntos</TabsTrigger>
          <TabsTrigger value="comparativa">Comparativa{comparativaResp && ` (${comparativa.length})`}</TabsTrigger>
        </TabsList>

        <TabsContent value="info" className="space-y-4">
          <Card>
            <CardContent className="p-4 sm:p-6 space-y-3">
              <FieldSectionLabel>Contacto</FieldSectionLabel>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {proveedor.telefono && (
                  <ContactRow
                    icon={Phone}
                    href={`tel:${proveedor.telefono}`}
                    className="text-sm hover:text-primary"
                  >
                    {proveedor.telefono}
                  </ContactRow>
                )}
                {proveedor.whatsapp && (
                  <ContactRow
                    icon={WhatsAppIcon}
                    href={`https://wa.me/${proveedor.whatsapp}`}
                    external
                    iconClassName="text-success-text"
                    className="text-sm text-success-text hover:underline"
                  >
                    {proveedor.whatsapp}
                    <ExternalLink className="h-3 w-3" />
                  </ContactRow>
                )}
                {proveedor.email && (
                  <ContactRow
                    icon={Mail}
                    href={`mailto:${proveedor.email}`}
                    className="text-sm hover:text-primary min-w-0"
                  >
                    <span className="truncate">{proveedor.email}</span>
                  </ContactRow>
                )}
                {proveedor.website && (
                  <ContactRow
                    icon={Globe}
                    href={proveedor.website}
                    external
                    iconClassName=""
                    className="text-sm text-primary hover:underline min-w-0"
                  >
                    <span className="truncate">{proveedor.website}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </ContactRow>
                )}
                {proveedor.direccion && (
                  <div className="flex items-start gap-2 text-sm sm:col-span-2">
                    <MapPin className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                    {proveedor.direccion}
                  </div>
                )}
              </div>
              {!proveedor.telefono && !proveedor.whatsapp && !proveedor.email && !proveedor.website && !proveedor.direccion && (
                <p className="text-sm text-muted-foreground italic">Sin datos de contacto</p>
              )}
            </CardContent>
          </Card>

          {(proveedor.razonSocial || proveedor.cuit || proveedor.condicionIva || proveedor.ingresosBrutos || proveedor.condicionPago || proveedor.diasPago != null) && (
            <Card>
              <CardContent className="p-4 sm:p-6 space-y-3">
                <FieldSectionLabel>Datos fiscales y condiciones</FieldSectionLabel>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  {proveedor.razonSocial && (
                    <FiscalField label="Razón social" value={proveedor.razonSocial} />
                  )}
                  {proveedor.cuit && (
                    <FiscalField label={getTaxIdLabel(pais)} value={proveedor.cuit} mono />
                  )}
                  {proveedor.condicionIva && (
                    <FiscalField label="Condición IVA" value={CONDICION_IVA_LABEL[proveedor.condicionIva] || proveedor.condicionIva} />
                  )}
                  {proveedor.ingresosBrutos && (
                    <FiscalField label="Ingresos Brutos" value={proveedor.ingresosBrutos} mono />
                  )}
                  {(proveedor.condicionPago || proveedor.diasPago != null) && (
                    <FiscalField label="Condición de pago" value={pagoLabel(proveedor)} />
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {(proveedor.leadTimeDias != null || proveedor.pedidoMinimo != null) && (
            <Card>
              <CardContent className="p-4 sm:p-6 space-y-3">
                <FieldSectionLabel icon={Truck}>Operativa</FieldSectionLabel>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  {proveedor.leadTimeDias != null && (
                    <FiscalField label="Demora de entrega" value={`${proveedor.leadTimeDias} día${proveedor.leadTimeDias === 1 ? "" : "s"}`} />
                  )}
                  {proveedor.pedidoMinimo != null && (
                    <FiscalField label="Pedido mínimo" value={formatPrice(proveedor.pedidoMinimo)} />
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {proveedor.notas && (
            <Card>
              <CardContent className="p-4 sm:p-6">
                <FieldSectionLabel className="mb-2">Notas</FieldSectionLabel>
                <p className="text-sm whitespace-pre-wrap text-muted-foreground">{proveedor.notas}</p>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-4 sm:p-6">
              <FieldSectionLabel className="mb-3">Valor del stock asociado</FieldSectionLabel>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-muted-foreground text-xs uppercase tracking-wide">A costo</div>
                  {/* null = el rol no puede ver costos de compra. */}
                  <div className="font-semibold">
                    {stats && stats.valorCostoStock !== null ? formatPrice(stats.valorCostoStock) : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground text-xs uppercase tracking-wide">A venta</div>
                  <div className="font-semibold text-success-text">{stats ? formatPrice(stats.valorVentaStock) : "—"}</div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="contactos">
          <ProveedorContactosTab proveedorId={proveedorId} />
        </TabsContent>

        <TabsContent value="catalogo">
          <ProveedorCatalogoTab proveedorId={proveedorId} />
        </TabsContent>

        <TabsContent value="adjuntos">
          <ProveedorAdjuntosTab proveedorId={proveedorId} />
        </TabsContent>

        <TabsContent value="productos">
          <Card>
            <CardContent className="p-0">
              {errorInventario && !inventarioResp ? (
                <ErrorDeCarga que="los productos" error={errorInventario} onReintentar={() => mutateInventario()} />
              ) : inventario.length === 0 ? (
                <EmptyState
                  icon={Package}
                  title="Sin productos"
                  description="No hay productos asociados a este proveedor."
                />
              ) : (
                <div className="divide-y">
                  {inventario.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-sm truncate">{item.nombre}</div>
                        <div className="text-xs text-muted-foreground">{item.codigo}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm">
                          Stock: <span className={item.stock === 0 ? "text-destructive-text font-semibold" : "font-semibold"}>{item.stock}</span>
                        </div>
                        {item.precioCompra != null && (
                          <div className="text-xs text-muted-foreground">{formatPrice(item.precioCompra)}</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          <div className="mt-3 flex flex-wrap gap-2 justify-end">
            <Button variant="outline" size="sm" asChild>
              <Link href="/inventario">Ver inventario</Link>
            </Button>
            <Button variant="outline" size="sm" asChild disabled={inventario.length === 0}>
              <Link href={`/proveedores/${proveedorId}/ajuste-precios`}>
                <Calculator className="h-4 w-4 mr-1" />Ajuste masivo
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/inventario/importar-precios">
                <FileSpreadsheet className="h-4 w-4 mr-1" />Importar lista
              </Link>
            </Button>
          </div>
        </TabsContent>

        <TabsContent value="ordenes">
          <Card>
            <CardContent className="p-0">
              {errorOrdenes && !ocResp ? (
                <ErrorDeCarga que="las órdenes de compra" error={errorOrdenes} onReintentar={() => mutateOrdenes()} />
              ) : ordenes.length === 0 ? (
                <EmptyState
                  icon={ShoppingCart}
                  title="Sin órdenes de compra"
                  description="No hay órdenes de compra registradas para este proveedor."
                />
              ) : (
                <div className="divide-y">
                  {ordenes.map((oc) => {
                    const badge = estadoBadge(oc.estado)
                    return (
                      <div
                        key={oc.id}
                        className="flex items-center justify-between gap-2 p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm">{oc.numeroOC}</span>
                            <StatusPill tone={badge.tone} size="sm" className="text-xs">{badge.label}</StatusPill>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            Emisión: {formatDate(oc.fechaEmision, timezone)}
                          </div>
                        </div>
                        <div className="text-sm font-semibold shrink-0">{formatPrice(oc.total)}</div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/ordenes-compra`}>
                Ver todas
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link href={`/ordenes-compra?nueva=1&proveedorId=${proveedorId}`}>
                <Plus className="h-4 w-4 mr-1" />Nueva OC
              </Link>
            </Button>
          </div>
        </TabsContent>

        <TabsContent value="comparativa">
          <Card>
            <CardContent className="p-4 sm:p-6 space-y-3">
              <div className="flex items-center gap-2 flex-wrap text-sm">
                <ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
                <span className="font-semibold">Productos compartidos con otros proveedores:</span>
                {comparativaResp && <Badge variant="outline">{comparativa.length}</Badge>}
                {cheapestCount > 0 && (
                  <Badge variant="default" className="bg-success">
                    <TrendingDown className="h-3 w-3 mr-1" />
                    {cheapestCount} más baratos acá
                  </Badge>
                )}
                {cheaperCount > 0 && (
                  <Badge variant="destructive">
                    <TrendingUp className="h-3 w-3 mr-1" />
                    {cheaperCount} más caros acá
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Se comparan por el código de inventario. Solo aparecen los productos que tenés con más de un proveedor.
              </p>
            </CardContent>
          </Card>

          <Card className="mt-3">
            <CardContent className="p-0">
              {errorComparativa && !comparativaResp ? (
                <ErrorDeCarga que="la comparativa" error={errorComparativa} onReintentar={() => mutateComparativa()} />
              ) : comparativa.length === 0 ? (
                <EmptyState
                  icon={ArrowLeftRight}
                  title="Sin comparativa"
                  description="No hay productos compartidos con otros proveedores."
                />
              ) : (
                <div className="overflow-auto">
                  <table className="w-full text-xs sm:text-sm">
                    <thead className="bg-muted/50 sticky top-0">
                      <tr>
                        <th className="px-3 py-2 text-left">Código</th>
                        <th className="px-3 py-2 text-left">Producto</th>
                        <th className="px-3 py-2 text-right">Mi costo</th>
                        <th className="px-3 py-2 text-left">Otros proveedores</th>
                        <th className="px-3 py-2 text-right">Mejor precio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparativa.map((c) => {
                        const cheapest = c.mineIsCheapest
                        const dif =
                          c.mine?.precioCompra != null && c.minPrecioCompra != null && c.minPrecioCompra > 0
                            ? ((c.mine.precioCompra - c.minPrecioCompra) / c.minPrecioCompra) * 100
                            : null
                        return (
                          <tr key={c.codigo} className="border-t">
                            <td className="px-3 py-2 font-mono text-xs whitespace-nowrap">{c.codigo}</td>
                            <td className="px-3 py-2 max-w-[240px] truncate" title={c.nombre}>{c.nombre}</td>
                            <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                              {c.mine?.precioCompra != null ? (
                                <span className={cheapest ? "text-success-text font-semibold" : ""}>
                                  {formatPrice(c.mine.precioCompra)}
                                </span>
                              ) : (
                                "—"
                              )}
                              {dif != null && dif > 0 && (
                                <span className="ml-1 text-xs text-destructive-text">+{dif.toFixed(0)}%</span>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex flex-wrap gap-1.5">
                                {c.others.map((o) => (
                                  <span
                                    key={o.itemId}
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs border ${
                                      o.precioCompra != null && o.precioCompra === c.minPrecioCompra
                                        ? "border-success/50 bg-success/10"
                                        : "border-muted-foreground/20 bg-muted/30"
                                    }`}
                                    title={o.proveedorNombre}
                                  >
                                    <Link
                                      href={`/proveedores/${o.proveedorId}`}
                                      className="hover:underline truncate max-w-[120px]"
                                    >
                                      {o.proveedorNombre}
                                    </Link>
                                    <span className="tabular-nums">
                                      {o.precioCompra != null ? formatPrice(o.precioCompra) : "—"}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-semibold text-success-text">
                              {c.minPrecioCompra != null ? formatPrice(c.minPrecioCompra) : "—"}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}

function FiscalField({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={mono ? "font-mono text-sm" : "text-sm"}>{value}</div>
    </div>
  )
}

function KpiCard({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode
  label: string
  value: string
  sub?: React.ReactNode
}) {
  return (
    <Card>
      <CardContent className="p-3 sm:p-4">
        <div className="flex items-center gap-2 text-muted-foreground text-xs uppercase tracking-wide">
          {icon}
          {label}
        </div>
        <div className="mt-1 text-base sm:text-lg font-semibold truncate">{value}</div>
        {sub && <div className="text-xs mt-1">{sub}</div>}
      </CardContent>
    </Card>
  )
}

"use client"

import { useState } from "react"
import useSWR from "swr"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Package,
  DollarSign,
  TrendingUp,
  AlertTriangle,
  RotateCcw,
  Layers,
  Wallet,
} from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { AvisoExcluidos, prefijoAprox } from "@/components/inventario/aviso-valuacion"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { cuantos } from "@/lib/ordenes/cuantos"

const TABS = [
  { id: "rotacion", label: "Rotación", icon: RotateCcw },
  { id: "muerto", label: "Stock muerto", icon: AlertTriangle },
  { id: "reorden", label: "Punto de reorden", icon: Package },
  { id: "categorias", label: "Por categoría", icon: Layers },
] as const

type TabId = typeof TABS[number]["id"]

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function InventarioAnalytics({ open, onOpenChange }: Props) {
  const { formatPrice } = useCurrency()
  const [activeTab, setActiveTab] = useState<TabId>("rotacion")

  const { data, error, isLoading, mutate } = useSWR(
    open ? "/api/reportes/inventario-analytics" : null,
    leerApi,
    { revalidateOnFocus: false, dedupingInterval: 30000 }
  )

  // El servidor devuelve null en el costo por item (precioCompra y su derivado
  // capitalInmovilizado) cuando el rol no puede ver costos de compra: acá llega
  // un VENDEDOR sin el opt-in de inventario, porque la ruta es
  // requireAdminOrVendedor. Sumar esos null los coerce a 0, así que el total se
  // oculta en vez de mostrar "$0 inmovilizado" sobre una tabla con filas.
  // Un null suelto por item también puede ser "sin equivalente en moneda local"
  // (ítem en divisa sin cotización): eso se pinta "—". Lo que oculta la columna es
  // el null del costo de la organización, que viaja con el mismo gate.
  const costosPorItemOcultos = data?.valorizacion?.valorCosto === null

  // Mismo null para el costo por categoría, que se reduce a un item cuando la
  // categoría tiene un único SKU.
  const costoPorCategoriaOculto = Array.isArray(data?.porCategoria)
    && data.porCategoria.some((c: any) => c.valorCosto === null)

  // Y mismo null para las cifras de organización: con totalItems === 1 —una org
  // nueva, o de un solo SKU— valorCosto / totalUnidades es el costo unitario
  // exacto, y las dos cifras viajan en la misma valorización. margenPotencial
  // cae con él porque es valorVenta - valorCosto. Se ocultan las tarjetas en vez
  // de pintar "$0", que se lee como un inventario sin valor.
  const costoOrgOculto = data?.valorizacion?.valorCosto === null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Análisis de inventario</DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <div className="space-y-4">
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              {[...Array(4)].map((_, i) => (
                <Card key={i}><CardContent className="p-4"><div className="h-12 bg-muted animate-pulse rounded" /></CardContent></Card>
              ))}
            </div>
            <div className="h-48 bg-muted animate-pulse rounded" />
          </div>
        ) : !data ? (
          <ErrorDeCarga que="el análisis del inventario" error={error} onReintentar={() => mutate()} />
        ) : (
          <div className="space-y-4">
            {/* Summary Cards */}
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              {!costoOrgOculto && (
                <Card>
                  <CardContent className="p-3">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-medium text-muted-foreground uppercase">Capital invertido</span>
                      <Wallet className="h-3.5 w-3.5 text-muted-foreground" />
                    </div>
                    <div className="text-lg font-bold">{prefijoAprox(data.valorizacion.aproximado)}{formatPrice(data.valorizacion.valorCosto)}</div>
                  </CardContent>
                </Card>
              )}
              <Card>
                <CardContent className="p-3">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-medium text-muted-foreground uppercase">Valor en venta</span>
                    <DollarSign className="h-3.5 w-3.5 text-muted-foreground" />
                  </div>
                  <div className="text-lg font-bold">{prefijoAprox(data.valorizacion.aproximado)}{formatPrice(data.valorizacion.valorVenta)}</div>
                </CardContent>
              </Card>
              {!costoOrgOculto && (
                <Card>
                  <CardContent className="p-3">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-medium text-muted-foreground uppercase">Margen potencial</span>
                      <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
                    </div>
                    <div className="text-lg font-bold text-success-text">{prefijoAprox(data.valorizacion.aproximado)}{formatPrice(data.valorizacion.margenPotencial)}</div>
                    <p className="text-xs text-muted-foreground">
                      {data.valorizacion.valorCosto > 0
                        ? `${((data.valorizacion.margenPotencial / data.valorizacion.valorCosto) * 100).toFixed(1)}% sobre costo`
                        : ""}
                    </p>
                  </CardContent>
                </Card>
              )}
              <Card>
                <CardContent className="p-3">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-medium text-muted-foreground uppercase">Stock total</span>
                    <Package className="h-3.5 w-3.5 text-muted-foreground" />
                  </div>
                  <div className="text-lg font-bold">{data.valorizacion.totalUnidades}</div>
                  <p className="text-xs text-muted-foreground">{cuantos(data.valorizacion.totalItems, "producto", "productos")}</p>
                </CardContent>
              </Card>
            </div>
            <AvisoExcluidos n={data.valorizacion.excluidosSinCotizacion} />

            {/* Tabs */}
            <div className="flex flex-wrap gap-1 border-b pb-1">
              {TABS.map(tab => {
                const Icon = tab.icon
                return (
                  <Button
                    key={tab.id}
                    variant={activeTab === tab.id ? "default" : "ghost"}
                    size="sm"
                    aria-pressed={activeTab === tab.id}
                    className="text-xs gap-1.5"
                    onClick={() => setActiveTab(tab.id)}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                    {tab.id === "reorden" && data.alertasReorden.length > 0 && (
                      <Badge variant="destructive" className="text-xs leading-none px-1 py-0 h-4 ml-1">
                        {data.alertasReorden.length}
                      </Badge>
                    )}
                  </Button>
                )
              })}
            </div>

            {/* Tab Content */}
            {activeTab === "rotacion" && (
              <div>
                <p className="text-xs text-muted-foreground mb-3">Productos con mayor rotación en los últimos 90 días</p>
                {data.rotacion.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">Sin datos de rotación</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-xs text-muted-foreground">
                          <th className="pb-2 pr-2">#</th>
                          <th className="pb-2 pr-2">Producto</th>
                          <th className="pb-2 pr-2">Código</th>
                          <th className="pb-2 pr-2 text-right">Vendidas</th>
                          <th className="pb-2 pr-2 text-right">Stock</th>
                          <th className="pb-2 text-right">Rotación</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.rotacion.map((item: any, i: number) => (
                          <tr key={item.inventarioId} className="border-b last:border-0">
                            <td className="py-2 pr-2 text-muted-foreground">{i + 1}</td>
                            <td className="py-2 pr-2 font-medium">{item.nombre}</td>
                            <td className="py-2 pr-2 text-xs text-muted-foreground">{item.codigo}</td>
                            <td className="py-2 pr-2 text-right">{item.totalVendido}</td>
                            <td className="py-2 pr-2 text-right">{item.stock}</td>
                            <td className="py-2 text-right">
                              <Badge variant={
                                item.tasaRotacion > 4 ? "default" :
                                item.tasaRotacion > 2 ? "secondary" : "outline"
                              } className={`text-xs ${
                                item.tasaRotacion > 4 ? "border-transparent bg-success/15 text-success-text hover:bg-success/15" :
                                item.tasaRotacion > 2 ? "border-transparent bg-warning/15 text-warning-text hover:bg-warning/15" : ""
                              }`}>
                                {item.tasaRotacion}x
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === "muerto" && (
              <div>
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs text-muted-foreground">Productos sin ventas en 90 días con stock disponible</p>
                  {data.sinMovimiento.length > 0 && !costosPorItemOcultos && (
                    <Badge variant="destructive" className="text-xs">
                      {formatPrice(data.sinMovimiento.reduce((s: number, i: any) => s + (i.capitalInmovilizado ?? 0), 0))} inmovilizado
                    </Badge>
                  )}
                </div>
                {data.sinMovimiento.length === 0 ? (
                  <p className="text-sm text-success-text py-4 text-center">No hay stock muerto</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-xs text-muted-foreground">
                          <th className="pb-2 pr-2">Producto</th>
                          <th className="pb-2 pr-2">Código</th>
                          <th className="pb-2 pr-2 text-right">Stock</th>
                          {!costosPorItemOcultos && (
                            <>
                              <th className="pb-2 pr-2 text-right">P. Costo</th>
                              <th className="pb-2 text-right">Capital inmovilizado</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {data.sinMovimiento.map((item: any) => (
                          <tr key={item.id} className="border-b last:border-0">
                            <td className="py-2 pr-2 font-medium">{item.nombre}</td>
                            <td className="py-2 pr-2 text-xs text-muted-foreground">{item.codigo}</td>
                            <td className="py-2 pr-2 text-right">{item.stock}</td>
                            {!costosPorItemOcultos && (
                              <>
                                <td className="py-2 pr-2 text-right">{item.precioCompra == null ? "—" : formatPrice(item.precioCompra)}</td>
                                <td className="py-2 text-right font-medium text-destructive-text">{item.capitalInmovilizado == null ? "—" : formatPrice(item.capitalInmovilizado)}</td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === "reorden" && (
              <div>
                <p className="text-xs text-muted-foreground mb-3">
                  Productos que necesitan reposición según la velocidad de venta (últimos 90 días, demora de entrega de 2 semanas)
                </p>
                {data.alertasReorden.length === 0 ? (
                  <p className="text-sm text-success-text py-4 text-center">Todos los productos tienen stock suficiente</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-xs text-muted-foreground">
                          <th className="pb-2 pr-2">Producto</th>
                          <th className="pb-2 pr-2 text-right">Stock</th>
                          <th className="pb-2 pr-2 text-right">Venta/día</th>
                          <th className="pb-2 pr-2 text-right">Días restantes</th>
                          <th className="pb-2 pr-2 text-right">Punto de reorden</th>
                          <th className="pb-2 text-right">Pedir</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.alertasReorden.map((item: any) => (
                          <tr key={item.id} className={`border-b last:border-0 ${
                            item.diasHastaAgotamiento <= 7 ? "bg-destructive/5" :
                            item.diasHastaAgotamiento <= 14 ? "bg-warning/5" : ""
                          }`}>
                            <td className="py-2 pr-2">
                              <div className="font-medium">{item.nombre}</div>
                              <div className="text-xs text-muted-foreground">{item.codigo}</div>
                            </td>
                            <td className="py-2 pr-2 text-right font-medium">{item.stock}</td>
                            <td className="py-2 pr-2 text-right">{item.promedioDiario}</td>
                            <td className="py-2 pr-2 text-right">
                              <span className={`font-medium ${
                                item.diasHastaAgotamiento <= 7 ? "text-destructive-text" :
                                item.diasHastaAgotamiento <= 14 ? "text-warning-text" : ""
                              }`}>
                                {cuantos(item.diasHastaAgotamiento, "día", "días")}
                              </span>
                            </td>
                            <td className="py-2 pr-2 text-right">{item.puntoReorden}</td>
                            <td className="py-2 text-right">
                              <Badge variant="outline" className="text-xs font-bold">
                                +{item.cantidadSugerida}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === "categorias" && (
              <div>
                <p className="text-xs text-muted-foreground mb-3">Resumen de inventario por categoría</p>
                {data.porCategoria.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">Sin datos</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-xs text-muted-foreground">
                          <th className="pb-2 pr-2">Categoría</th>
                          <th className="pb-2 pr-2 text-right">Productos</th>
                          <th className="pb-2 pr-2 text-right">Unidades</th>
                          {!costoPorCategoriaOculto && <th className="pb-2 pr-2 text-right">Valor costo</th>}
                          <th className="pb-2 text-right">Valor venta</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.porCategoria.map((cat: any) => (
                          <tr key={cat.categoria} className="border-b last:border-0">
                            <td className="py-2 pr-2 font-medium">{cat.categoria}</td>
                            <td className="py-2 pr-2 text-right">{cat.items}</td>
                            <td className="py-2 pr-2 text-right">{cat.stock}</td>
                            {!costoPorCategoriaOculto && (
                              <td className="py-2 pr-2 text-right text-muted-foreground">{formatPrice(cat.valorCosto)}</td>
                            )}
                            <td className="py-2 text-right font-medium">{formatPrice(cat.valorVenta)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="font-bold border-t-2">
                          <td className="pt-2 pr-2">Total</td>
                          <td className="pt-2 pr-2 text-right">{data.porCategoria.reduce((s: number, c: any) => s + c.items, 0)}</td>
                          <td className="pt-2 pr-2 text-right">{data.porCategoria.reduce((s: number, c: any) => s + c.stock, 0)}</td>
                          {!costoPorCategoriaOculto && (
                            <td className="pt-2 pr-2 text-right">{formatPrice(data.porCategoria.reduce((s: number, c: any) => s + c.valorCosto, 0))}</td>
                          )}
                          <td className="pt-2 text-right">{formatPrice(data.porCategoria.reduce((s: number, c: any) => s + c.valorVenta, 0))}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

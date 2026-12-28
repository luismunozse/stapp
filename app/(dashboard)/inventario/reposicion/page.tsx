"use client"

import { useState, useMemo, useCallback, useEffect } from "react"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Truck,
  AlertTriangle,
  Flame,
  TrendingDown,
  Package,
  ChevronDown,
  ChevronRight,
  Sparkles,
} from "lucide-react"
import { PageShell } from "@/components/ui/page-shell"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { toast } from "sonner"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { cuantos } from "@/lib/ordenes/cuantos"
import { parseCantidad } from "@/lib/parse-money"

interface RepoItem {
  inventarioId: string
  codigo: string
  nombre: string
  categoria: string
  tipoDispositivo: string
  proveedorId: string | null
  proveedorNombre: string | null
  leadTimeDias: number | null
  stockActual: number
  stockMinimo: number | null
  puntoReorden: number | null
  stockMaximo: number | null
  umbralAplicado: number
  demanda30d: number
  demandaDiariaAvg: number
  diasStockRestante: number | null
  cantidadSugerida: number
  /** En moneda local (el servidor ya convirtió los artículos en divisa). */
  precioCompra: number
  costoEstimado: number
  prioridad: "CRITICA" | "ALTA" | "MEDIA" | "BAJA"
  moneda?: "USD" | "EUR" | null
  precioCompraOrigen?: number
  sinCotizacion?: boolean
}

interface GrupoProveedor {
  proveedorId: string | null
  proveedorNombre: string | null
  leadTimeDias: number | null
  items: RepoItem[]
  subtotal: number
}

interface ReposicionResp {
  coberturaDias: number
  totales: {
    items: number
    criticos: number
    altos: number
    costoTotal: number
    convertidos?: number
    sinCotizacion?: number
  }
  proveedores: GrupoProveedor[]
  /** Generar OC es solo de ADMIN. */
  puedeGenerarOC?: boolean
}

function prioridadBadge(p: RepoItem["prioridad"]) {
  switch (p) {
    case "CRITICA":
      return <Badge variant="outline" className="gap-1 border-destructive text-destructive-text bg-destructive/10"><Flame className="h-3 w-3" /> Crítica</Badge>
    case "ALTA":
      return <Badge variant="outline" className="gap-1 border-warning text-warning-text bg-warning/10"><AlertTriangle className="h-3 w-3" /> Alta</Badge>
    case "MEDIA":
      return <Badge variant="outline" className="gap-1 border-info/60 text-info-text"><TrendingDown className="h-3 w-3" /> Media</Badge>
    case "BAJA":
      return <Badge variant="outline" className="gap-1 text-muted-foreground">Baja</Badge>
  }
}

export default function ReposicionPage() {
  const router = useRouter()
  const { formatPrice } = useCurrency()
  const { confirm } = useModal()
  const [coberturaDias, setCoberturaDias] = useState(30)
  const [soloCriticos, setSoloCriticos] = useState(false)

  const url = `/api/inventario/reposicion?coberturaDias=${coberturaDias}&soloCriticos=${soloCriticos}`
  const { data, error, isLoading, mutate } = useSWR<ReposicionResp>(url, leerApi)

  // Local edits: { [inventarioId]: cantidad } y selección { [inventarioId]: boolean }
  const [cantidades, setCantidades] = useState<Record<string, number>>({})
  const [seleccion, setSeleccion] = useState<Record<string, boolean>>({})
  const [expandidos, setExpandidos] = useState<Record<string, boolean>>({})
  const [generating, setGenerating] = useState(false)

  // Inicializar cantidades + seleccion cuando llegan datos
  useEffect(() => {
    if (!data) return
    const nuevasCants: Record<string, number> = {}
    const nuevaSel: Record<string, boolean> = {}
    const nuevoExp: Record<string, boolean> = {}
    for (const g of data.proveedores) {
      nuevoExp[g.proveedorId || "__none__"] = true
      for (const it of g.items) {
        nuevasCants[it.inventarioId] = it.cantidadSugerida
        // Pre-seleccionar críticos y altos
        nuevaSel[it.inventarioId] = it.prioridad === "CRITICA" || it.prioridad === "ALTA"
      }
    }
    setCantidades(nuevasCants)
    setSeleccion(nuevaSel)
    setExpandidos((prev) => ({ ...nuevoExp, ...prev }))
  }, [data])

  const seleccionados = useMemo(() => {
    if (!data) return [] as { grupo: GrupoProveedor; items: RepoItem[]; subtotal: number }[]
    return data.proveedores
      .map((g) => {
        const items = g.items.filter((it) => seleccion[it.inventarioId] && (cantidades[it.inventarioId] ?? 0) > 0)
        const subtotal = items.reduce((s, it) => s + (cantidades[it.inventarioId] ?? 0) * it.precioCompra, 0)
        return { grupo: g, items, subtotal }
      })
      .filter((g) => g.items.length > 0)
  }, [data, seleccion, cantidades])

  const totalSeleccionado = seleccionados.reduce((s, g) => s + g.subtotal, 0)
  const itemsSeleccionados = seleccionados.reduce((s, g) => s + g.items.length, 0)

  const toggleGrupo = useCallback((key: string, value: boolean) => {
    if (!data) return
    const grupo = data.proveedores.find((g) => (g.proveedorId || "__none__") === key)
    if (!grupo) return
    setSeleccion((prev) => {
      const next = { ...prev }
      for (const it of grupo.items) next[it.inventarioId] = value
      return next
    })
  }, [data])

  const handleGenerar = async () => {
    if (seleccionados.length === 0) return
    const ok = await confirm({
      title: "¿Generar órdenes de compra?",
      description: `${seleccionados.length === 1 ? "Se va a crear 1 orden" : `Se van a crear ${seleccionados.length} órdenes`} en borrador con ${itemsSeleccionados} ${itemsSeleccionados === 1 ? "ítem" : "ítems"} por ${formatPrice(totalSeleccionado)}.`,
      confirmText: "Generar",
      variant: "info",
    })
    if (!ok) return
    setGenerating(true)
    try {
      const body = {
        grupos: seleccionados.map((g) => ({
          proveedorId: g.grupo.proveedorId,
          notas: `Reposición sugerida (cobertura ${coberturaDias}d)`,
          items: g.items.map((it) => ({
            inventarioId: it.inventarioId,
            cantidad: cantidades[it.inventarioId],
            precioUnitario: it.precioCompra,
            descripcion: `${it.nombre} (${it.codigo})`,
          })),
        })),
      }
      const res = await fetch("/api/inventario/reposicion/generar-oc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok && res.status !== 207) {
        toast.error(json.error || "No se pudieron generar las órdenes de compra")
        return
      }
      if (json.errores > 0) {
        toast.warning(`Órdenes creadas: ${json.creadas}. No se pudieron crear: ${json.errores}.`)
      } else {
        toast.success(json.creadas === 1 ? "Se creó 1 orden en borrador" : `Se crearon ${json.creadas} órdenes en borrador`)
      }
      router.push("/ordenes-compra")
    } catch {
      toast.error("No pudimos confirmar si se crearon las órdenes", {
        description: "Revisalas en Órdenes de compra antes de intentarlo de nuevo.",
      })
    } finally {
      setGenerating(false)
    }
  }

  return (
    <PageShell
      title="Reposición sugerida"
      description="Sugerencias basadas en stock, umbrales, demanda de 30 días y demora de entrega del proveedor."
      icon={Sparkles}
      backHref="/inventario"
      className="space-y-4"
    >
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <label htmlFor="cobertura" className="text-xs text-muted-foreground">Cobertura</label>
          <Select value={String(coberturaDias)} onValueChange={(v) => setCoberturaDias(Number(v))}>
            <SelectTrigger id="cobertura" className="w-32 h-8"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="7">7 días</SelectItem>
              <SelectItem value="14">14 días</SelectItem>
              <SelectItem value="30">30 días</SelectItem>
              <SelectItem value="45">45 días</SelectItem>
              <SelectItem value="60">60 días</SelectItem>
              <SelectItem value="90">90 días</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button
          variant={soloCriticos ? "default" : "outline"}
          size="sm"
          aria-pressed={soloCriticos}
          onClick={() => setSoloCriticos((v) => !v)}
        >
          <Flame className="h-3.5 w-3.5 mr-1" />
          Solo críticos
        </Button>
        <Button variant="ghost" size="sm" onClick={() => mutate()}>
          Recalcular
        </Button>
      </div>

      {error && data && <ErrorDeCarga que="la reposición sugerida" error={error} conDatos onReintentar={() => mutate()} />}
      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card><CardContent className="p-3">
            <div className="text-xs uppercase text-muted-foreground">Ítems</div>
            <div className="text-xl font-bold">{data.totales.items}</div>
          </CardContent></Card>
          <Card><CardContent className="p-3">
            <div className="text-xs uppercase text-muted-foreground">Críticos</div>
            <div className="text-xl font-bold text-destructive-text">{data.totales.criticos}</div>
          </CardContent></Card>
          <Card><CardContent className="p-3">
            <div className="text-xs uppercase text-muted-foreground">Altos</div>
            <div className="text-xl font-bold text-warning-text">{data.totales.altos}</div>
          </CardContent></Card>
          <Card><CardContent className="p-3">
            <div className="text-xs uppercase text-muted-foreground">Costo total</div>
            <div className="text-lg font-bold">{formatPrice(data.totales.costoTotal)}</div>
          </CardContent></Card>
        </div>
      )}

      {data && ((data.totales.convertidos ?? 0) > 0 || (data.totales.sinCotizacion ?? 0) > 0) && (
        <p className="text-xs text-muted-foreground">
          {(data.totales.convertidos ?? 0) > 0 &&
            `Costos en moneda extranjera pasados a moneda local a la cotización de hoy: ${data.totales.convertidos}. `}
          {(data.totales.sinCotizacion ?? 0) > 0 &&
            `Sin cotización: ${data.totales.sinCotizacion}. Figuran con costo 0, completá el precio en la orden de compra.`}
        </p>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <AroCarga className="h-6 w-6 text-muted-foreground" />
        </div>
      ) : !data ? (
        <ErrorDeCarga que="la reposición sugerida" error={error} onReintentar={() => mutate()} />
      ) : data.proveedores.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Nada que reponer. Todo el stock está por encima del umbral.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {data.proveedores.map((g) => {
            const key = g.proveedorId || "__none__"
            const expanded = expandidos[key] ?? true
            const seleccionadosGrupo = g.items.filter((it) => seleccion[it.inventarioId]).length
            const allSelected = seleccionadosGrupo === g.items.length
            return (
              <Card key={key}>
                <CardHeader
                  className="relative p-3 cursor-pointer hover:bg-muted/30"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      {/* Su área cubre la cabecera: la casilla va por encima. */}
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "Ocultar" : "Mostrar"} ítems de ${g.proveedorNombre || "sin proveedor"}`}
                        onClick={() => setExpandidos((p) => ({ ...p, [key]: !expanded }))}
                        className="shrink-0 rounded after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
                      >
                        {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                      <input
                        type="checkbox"
                        aria-label={`Seleccionar todos los ítems de ${g.proveedorNombre || "sin proveedor"}`}
                        checked={allSelected}
                        ref={(el) => { if (el) el.indeterminate = seleccionadosGrupo > 0 && !allSelected }}
                        onChange={(e) => toggleGrupo(key, e.target.checked)}
                        className="relative z-10 h-4 w-4"
                      />
                      <Truck className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <CardTitle className="text-sm font-medium truncate">
                        {g.proveedorNombre || "Sin proveedor asignado"}
                      </CardTitle>
                      {g.leadTimeDias !== null && (
                        <Badge variant="secondary" className="text-xs">Entrega en {g.leadTimeDias} {g.leadTimeDias === 1 ? "día" : "días"}</Badge>
                      )}
                      <Badge variant="outline" className="text-xs shrink-0 whitespace-nowrap">{g.items.length} {g.items.length === 1 ? "ítem" : "ítems"}</Badge>
                    </div>
                    <div className="text-sm font-semibold shrink-0">{formatPrice(g.subtotal)}</div>
                  </div>
                </CardHeader>
                {expanded && (
                  <CardContent className="p-0">
                    <div className="divide-y text-sm">
                      {g.items.map((it) => {
                        const checked = !!seleccion[it.inventarioId]
                        const qty = cantidades[it.inventarioId] ?? 0
                        return (
                          <div key={it.inventarioId} className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-3 py-2">
                            <input
                              type="checkbox"
                              aria-label={`Seleccionar ${it.nombre}`}
                              checked={checked}
                              onChange={(e) =>
                                setSeleccion((p) => ({ ...p, [it.inventarioId]: e.target.checked }))
                              }
                              className="h-4 w-4 shrink-0"
                            />
                            <div className="flex-1 min-w-0 basis-[calc(100%-1.5rem)] sm:basis-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-medium truncate">{it.nombre}</span>
                                {prioridadBadge(it.prioridad)}
                                <Badge variant="secondary" className="text-xs">{it.codigo}</Badge>
                              </div>
                              <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-3 flex-wrap">
                                <span>Stock {it.stockActual} / umbral {it.umbralAplicado}</span>
                                {it.demanda30d > 0 && (
                                  <span>{it.demanda30d} vendidos en 30 días ({it.demandaDiariaAvg.toFixed(2)} por día)</span>
                                )}
                                {it.diasStockRestante !== null && (
                                  <span className={it.diasStockRestante <= (it.leadTimeDias ?? 7) ? "text-warning-text font-medium" : ""}>
                                    Alcanza para {cuantos(Math.round(it.diasStockRestante), "día", "días")}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="ml-auto flex items-center gap-2 shrink-0">
                              <div className="w-20 shrink-0">
                                <Input
                                  type="number"
                                  min={0}
                                  step={1}
                                  aria-label={`Cantidad a pedir de ${it.nombre}`}
                                  value={qty}
                                  onChange={(e) =>
                                    setCantidades((p) => ({
                                      ...p,
                                      [it.inventarioId]: Math.max(0, parseCantidad(e.target.value) ?? 0),
                                    }))
                                  }
                                  className="h-8 text-center text-sm"
                                />
                              </div>
                              <div className="min-w-24 text-right text-xs shrink-0 whitespace-nowrap">
                                {formatPrice(qty * it.precioCompra)}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {itemsSeleccionados > 0 && (
        <div className="sticky bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] lg:bottom-4 z-10 flex items-center justify-between gap-3 rounded-lg border bg-background shadow-lg p-3">
          <div className="text-sm">
            <span className="font-semibold">{itemsSeleccionados} {itemsSeleccionados === 1 ? "ítem" : "ítems"}</span> en{" "}
            <span className="font-semibold">{seleccionados.length} {seleccionados.length === 1 ? "orden" : "órdenes"}</span> ·{" "}
            <span className="font-bold">{formatPrice(totalSeleccionado)}</span>
          </div>
          {data?.puedeGenerarOC === false ? (
            <span className="text-xs text-muted-foreground">
              Solo un administrador puede generar las órdenes de compra.
            </span>
          ) : (
            <Button onClick={handleGenerar} disabled={generating}>
              {generating && <AroCarga className="h-4 w-4 mr-1" />}
              <Truck className="h-4 w-4 mr-1" /> Generar {seleccionados.length} {seleccionados.length === 1 ? "orden" : "órdenes"}
            </Button>
          )}
        </div>
      )}
    </PageShell>
  )
}

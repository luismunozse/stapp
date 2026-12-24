"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Package,
  Plus,
  Trash2,
  Search,
  Hammer,
  Wrench,
  AlertTriangle,
  Layers,
  ChevronRight,
} from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import type { MonedaCatalogo } from "@/lib/currency/catalogo"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { AvisoNoCargo } from "@/components/inventario/aviso-no-cargo"
import { leerApi } from "@/lib/pedir-api"
import { parseCantidad } from "@/lib/parse-money"

interface Componente {
  id: string // id del row inventario_kit_items
  kitId: string
  componenteId: string
  cantidad: number
  esObligatorio: boolean
  notas: string | null
  orden: number
  componente: {
    id: string
    codigo: string
    nombre: string
    stock: number
    stockReservado: number
    disponible: number
    /** null cuando el rol no puede ver costos de compra (hasInventarioAccess). */
    precioCompra: number | null
    imagenUrl: string | null
    esKit: boolean
    tipoKit: string | null
    /** null = moneda local; si no, la divisa en que está el precio de compra. */
    moneda: MonedaCatalogo
  } | null
  /** En la moneda propia del componente. */
  subtotalCosto: number | null
}

interface ExplosionadoRow {
  componenteId: string
  codigo: string
  nombre: string
  cantidadTotal: number
  precioCompra: number | null
  costoSubtotal: number | null
  esKit: boolean
  profundidad: number
  moneda?: MonedaCatalogo
}

interface KitData {
  kit: {
    id: string
    codigo: string
    nombre: string
    stock: number
    stockReservado: number
    precioCompra: number | null
    precioVenta: number
    esKit: boolean
    tipoKit: "ENSAMBLADO" | "VIRTUAL" | null
    imagenUrl: string | null
  }
  componentes: Componente[]
  costoCalculado: number | null
  /** true: el rol ve costos pero algún componente no tiene equivalente local. */
  costoNoDisponible?: boolean
  monedaExtranjera?: string | null
  explosionado: ExplosionadoRow[] | null
}

interface SearchResultItem {
  id: string
  codigo: string
  nombre: string
  stock: number
  precioCompra: number | null
  moneda: MonedaCatalogo
  imagenUrl: string | null
}

interface DepositoOpt {
  id: string
  nombre: string
  principal: boolean
  sugerido: boolean
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  inventarioId: string
  inventarioNombre: string
  onSuccess?: () => void
}

type Tab = "receta" | "ensamblar" | "explosionado"

export function KitDialog({
  open,
  onOpenChange,
  inventarioId,
  inventarioNombre,
  onSuccess,
}: Props) {
  const { formatPrice } = useCurrency()
  const id = useId()
  const [tab, setTab] = useState<Tab>("receta")
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [data, setData] = useState<KitData | null>(null)
  const [error, setError] = useState("")
  const [errorCarga, setErrorCarga] = useState<unknown>(null)

  // Búsqueda
  const [searchTerm, setSearchTerm] = useState("")
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([])
  const [searching, setSearching] = useState(false)
  const [errorBusqueda, setErrorBusqueda] = useState(false)
  const [intentoBusqueda, setIntentoBusqueda] = useState(0)
  const searchDebounce = useRef<number | null>(null)

  // Ensamblar / desensamblar
  const [depositos, setDepositos] = useState<DepositoOpt[]>([])
  const [errorDepositos, setErrorDepositos] = useState(false)
  const [depositoId, setDepositoId] = useState<string>("")
  const [cantidadEnsamblar, setCantidadEnsamblar] = useState<string>("1")
  const [motivo, setMotivo] = useState("")

  const cargar = useCallback(
    async (explosionar = false) => {
      setLoading(true)
      setError("")
      try {
        const j: KitData = await leerApi(
          `/api/inventario/${inventarioId}/kit${explosionar ? "?explosionar=true" : ""}`
        )
        setData(j)
        setErrorCarga(null)
      } catch (e) {
        setErrorCarga(e)
      } finally {
        setLoading(false)
      }
    },
    [inventarioId]
  )

  useEffect(() => {
    if (!open) return
    setTab("receta")
    setSearchTerm("")
    setSearchResults([])
    setCantidadEnsamblar("1")
    setMotivo("")
    setData(null)
    cargar(false)
    // Cargar depósitos para el panel de ensamblar
    setErrorDepositos(false)
    leerApi("/api/depositos")
      .then((j) => {
        const rows = (j.data || j || []) as Array<{
          id: string
          nombre: string
          principal: boolean
          activo: boolean
          sugerido?: boolean
        }>
        const activos = rows
          .filter((d) => d.activo !== false)
          .map((d) => ({
            id: d.id,
            nombre: d.nombre,
            principal: d.principal,
            sugerido: d.sugerido === true,
          }))
        setDepositos(activos)
        // El que propone el servidor (sucursal de quien opera o principal de la
        // org); "el primer principal" por nombre podía ser el de otra sucursal.
        const inicial = activos.find((d) => d.sugerido) ?? activos.find((d) => d.principal)
        if (inicial) setDepositoId(inicial.id)
      })
      .catch(() => {
        setDepositos([])
        setErrorDepositos(true)
      })
  }, [open, cargar])

  // Búsqueda con debounce
  useEffect(() => {
    if (searchDebounce.current) {
      window.clearTimeout(searchDebounce.current)
    }
    if (searchTerm.trim().length < 2) {
      setSearchResults([])
      return
    }
    searchDebounce.current = window.setTimeout(async () => {
      setSearching(true)
      setErrorBusqueda(false)
      try {
        const j = await leerApi(
          `/api/inventario?search=${encodeURIComponent(searchTerm.trim())}&limit=10`
        )
        const rows = (j.data || []) as Array<{
          id: string
          codigo: string
          nombre: string
          stock: number
          precioCompra: number | null
          moneda?: MonedaCatalogo
          imagenUrl: string | null
        }>
        // Excluir el propio kit + los ya agregados
        const yaIds = new Set([
          inventarioId,
          ...(data?.componentes || []).map((c) => c.componenteId),
        ])
        setSearchResults(
          rows
            .filter((r) => !yaIds.has(r.id))
            .map((r) => ({
              id: r.id,
              codigo: r.codigo,
              nombre: r.nombre,
              stock: r.stock ?? 0,
              // No colapsar a 0: null significa "sin permiso", no "gratis".
              precioCompra: r.precioCompra == null ? null : Number(r.precioCompra),
              moneda: r.moneda ?? null,
              imagenUrl: r.imagenUrl ?? null,
            }))
        )
      } catch {
        setSearchResults([])
        setErrorBusqueda(true)
      } finally {
        setSearching(false)
      }
    }, 300)
    return () => {
      if (searchDebounce.current) window.clearTimeout(searchDebounce.current)
    }
  }, [searchTerm, inventarioId, data, intentoBusqueda])

  const agregarComponente = async (componenteId: string) => {
    setSubmitting(true)
    setError("")
    try {
      const res = await fetch(
        `/api/inventario/${inventarioId}/kit/componentes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ componenteId, cantidad: 1 }),
        }
      )
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || "Error al agregar componente")
      }
      setSearchTerm("")
      setSearchResults([])
      await cargar(false)
      onSuccess?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al agregar componente")
    } finally {
      setSubmitting(false)
    }
  }

  const actualizarComponente = async (
    kitItemId: string,
    patch: { cantidad?: number; esObligatorio?: boolean }
  ) => {
    setError("")
    try {
      const res = await fetch(
        `/api/inventario/kit/componentes/${kitItemId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        }
      )
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || "Error al actualizar")
      }
      await cargar(false)
      onSuccess?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al actualizar")
    }
  }

  const eliminarComponente = async (kitItemId: string) => {
    setError("")
    try {
      const res = await fetch(
        `/api/inventario/kit/componentes/${kitItemId}`,
        { method: "DELETE" }
      )
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || "Error al eliminar")
      }
      await cargar(false)
      onSuccess?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al eliminar")
    }
  }

  const cambiarTipoKit = async (nuevo: "ENSAMBLADO" | "VIRTUAL") => {
    setError("")
    try {
      const res = await fetch(`/api/inventario/${inventarioId}/kit`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ esKit: true, tipoKit: nuevo }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || "Error al cambiar tipo")
      }
      await cargar(false)
      onSuccess?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al cambiar tipo")
    }
  }

  const ensamblar = async (modo: "ENSAMBLAR" | "DESENSAMBLAR") => {
    const cant = Number(cantidadEnsamblar)
    if (!Number.isFinite(cant) || cant <= 0 || !Number.isInteger(cant)) {
      setError("La cantidad tiene que ser un número entero mayor a 0")
      return
    }
    setSubmitting(true)
    setError("")
    try {
      const endpoint =
        modo === "ENSAMBLAR"
          ? `/api/inventario/${inventarioId}/kit/ensamblar`
          : `/api/inventario/${inventarioId}/kit/desensamblar`
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cantidad: cant,
          depositoId: depositoId || null,
          motivo: motivo.trim() || null,
        }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || `Error al ${modo.toLowerCase()}`)
      }
      setMotivo("")
      await cargar(false)
      onSuccess?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error en operación")
    } finally {
      setSubmitting(false)
    }
  }

  const tipoKit = data?.kit.tipoKit
  const esEnsamblado = tipoKit === "ENSAMBLADO"
  const cantEnsamblarNum = Number(cantidadEnsamblar)
  const validacionEnsamblar = useMemo(() => {
    if (!data || !esEnsamblado) return { puede: false, razon: "" }
    if (!Number.isFinite(cantEnsamblarNum) || cantEnsamblarNum <= 0)
      return { puede: false, razon: "Ingresá una cantidad mayor a 0" }
    if (data.componentes.length === 0)
      return { puede: false, razon: "El kit todavía no tiene componentes" }
    for (const c of data.componentes) {
      if (!c.componente) continue
      const req = c.cantidad * cantEnsamblarNum
      if (c.componente.disponible < req) {
        return {
          puede: false,
          razon: `Falta stock de "${c.componente.nombre}" (se necesitan ${req}, hay ${c.componente.disponible})`,
        }
      }
    }
    return { puede: true, razon: "" }
  }, [data, esEnsamblado, cantEnsamblarNum])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1rem)] sm:max-w-4xl max-h-[90dvh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Package className="h-4 w-4" />
            Kit o combo
          </DialogTitle>
          <p className="text-xs text-muted-foreground truncate">
            {inventarioNombre}
          </p>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <AroCarga className="h-6 w-6 text-muted-foreground" />
          </div>
        ) : !data ? (
          <ErrorDeCarga que="el kit" error={errorCarga} onReintentar={() => cargar(false)} />
        ) : (
          <div className="flex flex-col gap-3 overflow-hidden">
            {errorCarga != null && tab !== "explosionado" && (
              <ErrorDeCarga que="el kit" error={errorCarga} conDatos onReintentar={() => cargar(false)} />
            )}
            {/* Header con tipo + costo */}
            <div className="flex items-center justify-between gap-3 flex-wrap rounded-md border bg-muted/30 p-3">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <Label htmlFor={`${id}-tipo`} className="text-xs whitespace-nowrap">Tipo</Label>
                  <Select
                    value={tipoKit ?? "ENSAMBLADO"}
                    onValueChange={(v) =>
                      cambiarTipoKit(v as "ENSAMBLADO" | "VIRTUAL")
                    }
                  >
                    <SelectTrigger id={`${id}-tipo`} className="h-8 w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ENSAMBLADO">
                        <div className="flex items-center gap-2">
                          <Hammer className="h-3.5 w-3.5" />
                          Ensamblado
                        </div>
                      </SelectItem>
                      <SelectItem value="VIRTUAL">
                        <div className="flex items-center gap-2">
                          <Layers className="h-3.5 w-3.5" />
                          Virtual
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Badge variant="secondary" className="text-xs">
                  Stock del kit: {data.kit.stock}
                </Badge>
                {data.kit.stockReservado > 0 && (
                  <Badge variant="outline" className="text-xs">
                    Reservado: {data.kit.stockReservado}
                  </Badge>
                )}
              </div>
              {data.costoCalculado !== null && (
                <div className="text-right">
                  <div className="text-xs uppercase text-muted-foreground">
                    Costo total de la receta
                  </div>
                  <div className="text-lg font-bold">
                    {formatPrice(data.costoCalculado)}
                  </div>
                </div>
              )}
              {data.costoCalculado === null && data.costoNoDisponible && (
                <div className="text-right text-xs text-muted-foreground">
                  {data.monedaExtranjera
                    ? `Costo no disponible: falta la cotización de ${data.monedaExtranjera}`
                    : "Costo no disponible"}
                </div>
              )}
            </div>

            <p className="text-xs text-muted-foreground">
              {esEnsamblado
                ? "Ensamblado: el kit tiene stock propio. Al ensamblar se descuentan los componentes y sube el stock del kit."
                : "Virtual: el kit no tiene stock propio. Por ahora la venta no descuenta los componentes: ajustá su stock a mano."}
            </p>

            <Tabs value={tab} onValueChange={(v) => {
              setTab(v as Tab)
              if (v === "explosionado" && !data.explosionado) {
                cargar(true)
              }
            }}>
              <TabsList>
                <TabsTrigger value="receta">Receta</TabsTrigger>
                <TabsTrigger value="ensamblar" disabled={!esEnsamblado}>
                  Ensamblar
                </TabsTrigger>
                <TabsTrigger value="explosionado">Desglose</TabsTrigger>
              </TabsList>

              {/* TAB: RECETA */}
              <TabsContent value="receta" className="space-y-3 overflow-y-auto max-h-[55vh] pr-1">
                {/* Buscador */}
                <div className="space-y-2">
                  <Label htmlFor={`${id}-buscar`} className="text-xs">Agregar componente</Label>
                  <div className="relative">
                    <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      id={`${id}-buscar`}
                      placeholder="Buscar ítem por nombre o código..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="pl-8 h-9"
                    />
                  </div>
                  {searchTerm.trim().length >= 2 && (
                    <div className="border rounded-md max-h-48 overflow-y-auto bg-background">
                      {searching ? (
                        <div className="flex items-center justify-center py-3">
                          <AroCarga className="h-4 w-4 text-muted-foreground" />
                        </div>
                      ) : errorBusqueda ? (
                        <AvisoNoCargo que="los ítems" className="border-0" onReintentar={() => setIntentoBusqueda((n) => n + 1)} />
                      ) : searchResults.length === 0 ? (
                        <div className="text-xs text-muted-foreground p-3 text-center">
                          No hay ítems que coincidan
                        </div>
                      ) : (
                        searchResults.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            disabled={submitting}
                            onClick={() => agregarComponente(r.id)}
                            className="w-full flex items-center gap-2 px-2 py-1.5 text-left hover:bg-muted/50 text-sm border-b last:border-b-0 disabled:opacity-50"
                          >
                            <Plus className="h-3.5 w-3.5 text-primary shrink-0" />
                            <div className="flex-1 min-w-0">
                              <div className="font-medium truncate">{r.nombre}</div>
                              <div className="text-xs text-muted-foreground">
                                {r.codigo} · Stock {r.stock}
                                {r.precioCompra !== null && (
                                  <>
                                    {" · "}
                                    <PrecioEnMoneda monto={r.precioCompra} moneda={r.moneda} />
                                  </>
                                )}
                              </div>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Lista componentes */}
                {data.componentes.length === 0 ? (
                  <div className="text-sm text-muted-foreground text-center py-6 border rounded-md">
                    Sin componentes. Agregá ítems desde el buscador.
                  </div>
                ) : (
                  <div className="border rounded-md divide-y">
                    {data.componentes.map((c) => {
                      if (!c.componente) return null
                      return (
                        <div
                          key={c.id}
                          className="flex items-center gap-2 p-2"
                        >
                          {c.componente.imagenUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={c.componente.imagenUrl}
                              alt=""
                              className="h-10 w-10 rounded object-cover border shrink-0"
                            />
                          ) : (
                            <div className="h-10 w-10 rounded border bg-muted flex items-center justify-center shrink-0">
                              <Package className="h-4 w-4 text-muted-foreground" />
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm truncate">
                                {c.componente.nombre}
                              </span>
                              {c.componente.esKit && (
                                <Badge variant="outline" className="text-xs">
                                  Sub-kit
                                </Badge>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {c.componente.codigo} · Disp.{" "}
                              {c.componente.disponible}
                              {c.componente.precioCompra !== null && (
                                <>
                                  {" · Costo "}
                                  <PrecioEnMoneda
                                    monto={c.componente.precioCompra}
                                    moneda={c.componente.moneda ?? null}
                                  />
                                </>
                              )}
                            </div>
                          </div>

                          <div className="w-20 shrink-0">
                            <Input
                              type="number"
                              min={1}
                              step={1}
                              aria-label={`Cantidad de ${c.componente.nombre}`}
                              defaultValue={c.cantidad}
                              key={`${c.id}-${c.cantidad}`}
                              onBlur={(e) => {
                                const v = parseCantidad(e.target.value)
                                if (v !== null && v > 0 && v !== c.cantidad) {
                                  actualizarComponente(c.id, { cantidad: v })
                                }
                              }}
                              className="h-8 text-center text-sm"
                            />
                          </div>

                          {c.subtotalCosto !== null && (
                            <div className="w-24 text-right text-xs shrink-0">
                              <PrecioEnMoneda
                                monto={c.subtotalCosto}
                                moneda={c.componente?.moneda ?? null}
                              />
                            </div>
                          )}

                          <div className="flex items-center gap-1 shrink-0">
                            <Switch
                              checked={c.esObligatorio}
                              onCheckedChange={(v) =>
                                actualizarComponente(c.id, { esObligatorio: v })
                              }
                              aria-label={`${c.componente.nombre}: obligatorio`}
                            />
                            <IconButton
                              label={`Quitar ${c.componente.nombre}`}
                              variant="ghost"
                              className="h-7 w-7"
                              onClick={() => eliminarComponente(c.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-destructive-text" />
                            </IconButton>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </TabsContent>

              {/* TAB: ENSAMBLAR */}
              <TabsContent value="ensamblar" className="space-y-3 overflow-y-auto max-h-[55vh] pr-1">
                {!esEnsamblado ? (
                  <div className="text-sm text-muted-foreground text-center py-6">
                    Solo los kits ensamblados se pueden ensamblar.
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <Label htmlFor={`${id}-cantidad`} className="text-xs">Cantidad</Label>
                        <Input
                          id={`${id}-cantidad`}
                          type="number"
                          min={1}
                          step={1}
                          value={cantidadEnsamblar}
                          onChange={(e) => setCantidadEnsamblar(e.target.value)}
                          className="mt-1 h-9"
                        />
                      </div>
                      <div>
                        <Label htmlFor={`${id}-deposito`} className="text-xs">Depósito (opcional)</Label>
                        <Select
                          value={depositoId}
                          onValueChange={setDepositoId}
                        >
                          <SelectTrigger id={`${id}-deposito`} className="mt-1 h-9">
                            <SelectValue placeholder="Total" />
                          </SelectTrigger>
                          <SelectContent>
                            {depositos.map((d) => (
                              <SelectItem key={d.id} value={d.id}>
                                {d.nombre}
                                {d.principal && " (principal)"}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {errorDepositos && (
                          <p role="alert" className="mt-1 text-xs text-destructive-text">No pudimos cargar los depósitos.</p>
                        )}
                      </div>
                    </div>

                    <div>
                      <Label htmlFor={`${id}-motivo`} className="text-xs">Motivo (opcional)</Label>
                      <Input
                        id={`${id}-motivo`}
                        value={motivo}
                        onChange={(e) => setMotivo(e.target.value)}
                        placeholder="Producción, reposición, etc."
                        className="mt-1 h-9"
                        maxLength={500}
                      />
                    </div>

                    {/* Vista previa del consumo */}
                    {cantEnsamblarNum > 0 && data.componentes.length > 0 && (
                      <div className="border rounded-md">
                        <div className="text-xs font-medium uppercase text-muted-foreground px-2 py-1 border-b bg-muted/30">
                          Se van a descontar
                        </div>
                        <div className="divide-y text-xs">
                          {data.componentes.map((c) => {
                            if (!c.componente) return null
                            const req = c.cantidad * cantEnsamblarNum
                            const insuf = c.componente.disponible < req
                            return (
                              <div
                                key={c.id}
                                className="flex items-center justify-between px-2 py-1.5"
                              >
                                <span className="truncate">
                                  {c.componente.nombre}
                                </span>
                                <span
                                  className={
                                    insuf
                                      ? "text-destructive-text font-medium"
                                      : "text-muted-foreground"
                                  }
                                >
                                  {req} / {c.componente.disponible} disp.
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {!validacionEnsamblar.puede && validacionEnsamblar.razon && (
                      <div className="flex items-start gap-2 text-xs rounded-md border border-warning/40 bg-warning/10 p-2 text-warning-text">
                        <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        <span>{validacionEnsamblar.razon}</span>
                      </div>
                    )}

                    <div className="flex gap-2">
                      <Button
                        onClick={() => ensamblar("ENSAMBLAR")}
                        disabled={!validacionEnsamblar.puede}
                        className="flex-1"
                        loading={submitting}
                      >
                        <Hammer className="h-4 w-4 mr-1" />
                        Ensamblar{cantEnsamblarNum > 0 ? ` ${cantEnsamblarNum} ${cantEnsamblarNum === 1 ? "kit" : "kits"}` : ""}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => ensamblar("DESENSAMBLAR")}
                        disabled={
                          submitting ||
                          cantEnsamblarNum <= 0 ||
                          data.kit.stock < cantEnsamblarNum
                        }
                        className="flex-1"
                      >
                        <Wrench className="h-4 w-4 mr-1" />
                        Desensamblar
                      </Button>
                    </div>
                  </div>
                )}
              </TabsContent>

              {/* TAB: EXPLOSIONADO */}
              <TabsContent value="explosionado" className="space-y-3 overflow-y-auto max-h-[55vh] pr-1">
                {data.explosionado == null ? (
                  // Mientras se pide, la ventana entera muestra el aro: llegar acá es que no vino.
                  <ErrorDeCarga que="el desglose" error={errorCarga} onReintentar={() => cargar(true)} />
                ) : data.explosionado.length === 0 ? (
                  <div className="text-sm text-muted-foreground text-center py-6">
                    El kit todavía no tiene componentes.
                  </div>
                ) : (
                  <div className="border rounded-md divide-y text-sm">
                    {data.explosionado.map((r) => (
                      <div
                        key={r.componenteId}
                        className="flex items-center gap-2 px-2 py-1.5"
                      >
                        <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium truncate">{r.nombre}</span>
                            {r.esKit && (
                              <Badge variant="outline" className="text-xs">
                                Sub-kit
                              </Badge>
                            )}
                            <Badge variant="secondary" className="text-xs">
                              {r.codigo}
                            </Badge>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-xs font-medium">
                            x {r.cantidadTotal}
                          </div>
                          {r.costoSubtotal !== null && (
                            <div className="text-xs text-muted-foreground">
                              <PrecioEnMoneda monto={r.costoSubtotal} moneda={r.moneda ?? null} />
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>

            {error && (
              <p role="alert" className="text-sm text-destructive-text flex items-center gap-1">
                <AlertTriangle className="h-3.5 w-3.5" />
                {error}
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

"use client"

import { useCallback, useEffect, useId, useState } from "react"
import Link from "next/link"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  Package,
  Plus,
  Hammer,
  Layers,
  Search,
  Settings,
} from "lucide-react"
import { PageShell } from "@/components/ui/page-shell"
import { useCurrency } from "@/contexts/currency-context"
import { KitDialog } from "@/components/inventario/kit-dialog"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

interface KitRow {
  id: string
  codigo: string
  nombre: string
  stock: number
  stockReservado: number
  /** null cuando el rol no puede ver costos de compra (hasInventarioAccess). */
  precioCompra: number | null
  precioVenta: number
  tipoKit: "ENSAMBLADO" | "VIRTUAL" | null
  imagenUrl: string | null
  categoria: string
  tipoDispositivo: string
  cantidadComponentes: number
  /** Suma del precio_compra de los componentes: mismo permiso que precioCompra. */
  costoCalculado: number | null
  /** true: el rol ve costos pero algún componente no tiene equivalente local (falta cotización). */
  costoNoDisponible?: boolean
}

function mensajeCostoNoDisponible(moneda: string | null | undefined): string {
  return moneda ? `Costo no disponible: falta la cotización de ${moneda}` : "Costo no disponible"
}

interface KitsResp {
  data: KitRow[]
  total: number
  monedaExtranjera?: string | null
}

export default function KitsPage() {
  const { formatPrice } = useCurrency()
  const [search, setSearch] = useState("")
  const [tipoKit, setTipoKit] = useState<string>("todos")
  const [debouncedSearch, setDebouncedSearch] = useState("")

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => window.clearTimeout(t)
  }, [search])

  const qs = new URLSearchParams()
  if (debouncedSearch) qs.set("search", debouncedSearch)
  if (tipoKit !== "todos") qs.set("tipoKit", tipoKit)
  const url = `/api/inventario/kits${qs.toString() ? `?${qs.toString()}` : ""}`

  const { data, error, isLoading, mutate } = useSWR<KitsResp>(url, leerApi)

  const [openKitId, setOpenKitId] = useState<string | null>(null)
  const [openKitNombre, setOpenKitNombre] = useState<string>("")
  const [nuevoOpen, setNuevoOpen] = useState(false)

  const handleAbrirKit = useCallback((row: KitRow) => {
    setOpenKitId(row.id)
    setOpenKitNombre(row.nombre)
  }, [])

  return (
    <PageShell
      title="Kits y combos"
      description="Ítems que se arman con otros. Ensamblado: tiene stock propio. Virtual: solo agrupa sus componentes."
      icon={Package}
      backHref="/inventario"
      actions={
        <Button onClick={() => setNuevoOpen(true)}>
          <Plus className="h-4 w-4 mr-1" /> Nuevo kit
        </Button>
      }
      className="space-y-4"
    >
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Buscar por nombre o código..."
            aria-label="Buscar kit"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9"
          />
        </div>
        <Select value={tipoKit} onValueChange={setTipoKit}>
          <SelectTrigger className="w-40 h-9" aria-label="Tipo de kit">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos los tipos</SelectItem>
            <SelectItem value="ENSAMBLADO">Ensamblado</SelectItem>
            <SelectItem value="VIRTUAL">Virtual</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error && data && <ErrorDeCarga que="los kits" error={error} conDatos onReintentar={() => mutate()} />}
      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <AroCarga className="h-6 w-6 text-muted-foreground" />
        </div>
      ) : error && !data ? (
        <ErrorDeCarga que="los kits" error={error} onReintentar={() => mutate()} />
      ) : !data || data.data.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground space-y-2">
            <Package className="h-8 w-8 mx-auto text-muted-foreground/50" />
            <div>{debouncedSearch || tipoKit !== "todos" ? "Ningún kit coincide con la búsqueda." : "Todavía no hay kits."}</div>
            <div className="text-xs">
              Creá uno nuevo, o editá un ítem y marcalo como kit.
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {data.data.map((k) => (
            <Card key={k.id} className="hover:border-primary/50 transition-colors">
              <CardContent className="p-3 space-y-2">
                <div className="flex items-start gap-2">
                  {k.imagenUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={k.imagenUrl}
                      alt=""
                      className="h-12 w-12 rounded object-cover border shrink-0"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded border bg-muted flex items-center justify-center shrink-0">
                      <Package className="h-5 w-5 text-muted-foreground" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm truncate">{k.nombre}</div>
                    <div className="text-xs text-muted-foreground">
                      {k.codigo}
                    </div>
                    <div className="flex items-center gap-1 mt-1 flex-wrap">
                      {k.tipoKit === "ENSAMBLADO" ? (
                        <Badge variant="outline" className="text-xs gap-1">
                          <Hammer className="h-3 w-3" /> Ensamblado
                        </Badge>
                      ) : k.tipoKit === "VIRTUAL" ? (
                        <Badge variant="outline" className="text-xs gap-1">
                          <Layers className="h-3 w-3" /> Virtual
                        </Badge>
                      ) : null}
                      <Badge variant="secondary" className="text-xs">
                        Stock {k.stock}
                      </Badge>
                    </div>
                  </div>
                </div>

                {/* costoCalculado viene en null cuando el rol no puede ver
                    costos: se oculta la celda entera. formatPrice(null)
                    devuelve "", que dejaba el label sin valor. */}
                <div
                  className={`grid ${k.costoCalculado !== null || k.costoNoDisponible ? "grid-cols-2" : "grid-cols-1"} gap-2 text-xs`}
                >
                  <div>
                    <div className="text-xs uppercase text-muted-foreground">
                      Componentes
                    </div>
                    <div className="font-semibold">{k.cantidadComponentes}</div>
                  </div>
                  {k.costoCalculado !== null && (
                    <div>
                      <div className="text-xs uppercase text-muted-foreground">
                        Costo receta
                      </div>
                      <div className="font-semibold">
                        {formatPrice(k.costoCalculado)}
                      </div>
                    </div>
                  )}
                  {k.costoCalculado === null && k.costoNoDisponible && (
                    <div className="text-xs text-muted-foreground">
                      {mensajeCostoNoDisponible(data?.monedaExtranjera)}
                    </div>
                  )}
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={() => handleAbrirKit(k)}
                >
                  <Settings className="h-3.5 w-3.5 mr-1" /> Gestionar
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {openKitId && (
        <KitDialog
          open={!!openKitId}
          onOpenChange={(o) => {
            if (!o) setOpenKitId(null)
          }}
          inventarioId={openKitId}
          inventarioNombre={openKitNombre}
          onSuccess={() => mutate()}
        />
      )}

      <NuevoKitDialog
        open={nuevoOpen}
        onOpenChange={setNuevoOpen}
        onCreated={(id, nombre) => {
          mutate()
          setNuevoOpen(false)
          setOpenKitId(id)
          setOpenKitNombre(nombre)
        }}
      />
    </PageShell>
  )
}

// Modal mínimo para crear un ítem kit en una operación.
function NuevoKitDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreated: (id: string, nombre: string) => void
}) {
  const id = useId()
  const [codigo, setCodigo] = useState("")
  const [nombre, setNombre] = useState("")
  const [tipoKit, setTipoKit] = useState<"ENSAMBLADO" | "VIRTUAL">("ENSAMBLADO")
  const [precioVenta, setPrecioVenta] = useState<number | null>(null)
  const [precioInvalido, setPrecioInvalido] = useState(false)
  const [categoria, setCategoria] = useState("Kit")
  const [tipoDispositivo, setTipoDispositivo] = useState("Kit")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open) {
      setCodigo("")
      setNombre("")
      setTipoKit("ENSAMBLADO")
      setPrecioVenta(null)
      setPrecioInvalido(false)
      setError("")
    }
  }, [open])

  const handleCreate = async () => {
    if (!codigo.trim() || !nombre.trim()) {
      setError("Completá el código y el nombre")
      return
    }
    if (precioInvalido) {
      setError("Revisá el precio de venta: no se entiende el importe")
      return
    }
    setSubmitting(true)
    setError("")
    try {
      // 1. Crear inventario
      const createRes = await fetch("/api/inventario", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          codigo: codigo.trim(),
          nombre: nombre.trim(),
          categoria: categoria || "Kit",
          tipoDispositivo: tipoDispositivo || "Kit",
          stock: 0,
          precioCompra: 0,
          precioVenta: precioVenta ?? 0,
          moneda: null,
        }),
      })
      if (!createRes.ok) {
        const j = await createRes.json().catch(() => ({}))
        throw new Error(j.error || "No pudimos crear el ítem")
      }
      const item = await createRes.json()
      const newId = item.id

      // 2. Marcar como kit
      const flagRes = await fetch(`/api/inventario/${newId}/kit`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ esKit: true, tipoKit }),
      })
      if (!flagRes.ok) {
        const j = await flagRes.json().catch(() => ({}))
        throw new Error(j.error || "No pudimos marcar el ítem como kit")
      }
      onCreated(newId, item.nombre || nombre.trim())
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos crear el kit")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plus className="h-4 w-4" /> Nuevo kit
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor={`${id}-codigo`} className="text-xs">Código *</Label>
              <Input
                id={`${id}-codigo`}
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                className="mt-1 h-9"
                placeholder="KIT-001"
                maxLength={50}
              />
            </div>
            <div>
              <Label htmlFor={`${id}-tipo`} className="text-xs">Tipo</Label>
              <Select
                value={tipoKit}
                onValueChange={(v) =>
                  setTipoKit(v as "ENSAMBLADO" | "VIRTUAL")
                }
              >
                <SelectTrigger id={`${id}-tipo`} className="mt-1 h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ENSAMBLADO">Ensamblado</SelectItem>
                  <SelectItem value="VIRTUAL">Virtual</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor={`${id}-nombre`} className="text-xs">Nombre *</Label>
            <Input
              id={`${id}-nombre`}
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              className="mt-1 h-9"
              placeholder="Combo Promo X"
              maxLength={200}
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label htmlFor={`${id}-precio`} className="text-xs">Precio de venta</Label>
              <MoneyInput
                id={`${id}-precio`}
                value={precioVenta}
                onValueChange={(monto, { invalido }) => {
                  setPrecioVenta(monto)
                  setPrecioInvalido(invalido)
                }}
                className="mt-1 h-9"
              />
            </div>
            <div>
              <Label htmlFor={`${id}-categoria`} className="text-xs">Categoría</Label>
              <Input
                id={`${id}-categoria`}
                value={categoria}
                onChange={(e) => setCategoria(e.target.value)}
                className="mt-1 h-9"
                maxLength={100}
              />
            </div>
            <div>
              <Label htmlFor={`${id}-equipo`} className="text-xs">Tipo de equipo</Label>
              <Input
                id={`${id}-equipo`}
                value={tipoDispositivo}
                onChange={(e) => setTipoDispositivo(e.target.value)}
                className="mt-1 h-9"
                maxLength={100}
              />
            </div>
          </div>
          {error && <p role="alert" className="text-sm text-destructive-text">{error}</p>}
          <p className="text-xs text-muted-foreground">
            Se crea el ítem con stock 0. Después agregás los componentes y, si
            es ensamblado, lo ensamblás para tener stock.
          </p>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancelar
          </Button>
          <Button onClick={handleCreate} disabled={submitting}>
            {submitting && <AroCarga className="h-4 w-4 mr-1" />}
            Crear kit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

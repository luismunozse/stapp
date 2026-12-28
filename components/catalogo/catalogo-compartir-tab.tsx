"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import {
  Save, CheckCircle2, AlertCircle, ImagePlus, Trash2,
  Plus, X, Truck, Shield, Undo2, CreditCard, Clock, Star, Phone, MapPin, type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import Link from "next/link"
import { useHasFeature } from "@/hooks/use-subscription"
import { subirImagenCatalogo } from "@/lib/catalogo/upload-imagen"
import { FotoPicker } from "./foto-picker"
import type { CatalogoConfig, TrustBadge, TrustBadgeIcon } from "@/types/database"

const TRUST_ICON_MAP: Record<TrustBadgeIcon, LucideIcon> = {
  truck: Truck,
  shield: Shield,
  undo: Undo2,
  card: CreditCard,
  clock: Clock,
  star: Star,
  check: CheckCircle2,
  phone: Phone,
  map: MapPin,
}

const TRUST_ICON_OPTIONS: Array<{ value: TrustBadgeIcon; label: string }> = [
  { value: "truck", label: "Envío" },
  { value: "shield", label: "Garantía" },
  { value: "undo", label: "Devolución" },
  { value: "card", label: "Pago" },
  { value: "clock", label: "Horario" },
  { value: "star", label: "Calidad" },
  { value: "check", label: "Confianza" },
  { value: "phone", label: "Contacto" },
  { value: "map", label: "Ubicación" },
]

const MAX_TRUST_BADGES = 6
import { CatalogoStatsCard } from "./catalogo-stats-card"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

interface CatalogoCompartirTabProps {
  /** Avisa al contenedor cada vez que se guarda algo, para refrescar el encabezado. */
  onConfigChange?: (config: CatalogoConfig, url: string) => void
  /** Estado publicado/no publicado cuando se cambia desde fuera de la pestaña. */
  activoExterno?: boolean
}

export function CatalogoCompartirTab({ onConfigChange, activoExterno }: CatalogoCompartirTabProps = {}) {
  const { hasFeature: hasCotizaciones, loading: planLoading } = useHasFeature("cotizaciones_online")
  // Mientras carga el plan no mostramos el aviso: evita un parpadeo falso.
  const soloWhatsapp = !planLoading && !hasCotizaciones
  const [config, setConfig] = useState<CatalogoConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const [savingActivo, setSavingActivo] = useState(false)

  const [slug, setSlug] = useState("")
  const [titulo, setTitulo] = useState("")
  const [descripcion, setDescripcion] = useState("")
  const [colorPrimary, setColorPrimary] = useState("#2563eb")
  const [whatsapp, setWhatsapp] = useState("")
  const [bannerUrl, setBannerUrl] = useState<string | null>(null)
  const [uploadingBanner, setUploadingBanner] = useState(false)
  const [activo, setActivo] = useState(false)
  const [reservaHoras, setReservaHoras] = useState("48")
  const [maxUnidades, setMaxUnidades] = useState("20")
  const [trustBadges, setTrustBadges] = useState<TrustBadge[]>([])

  const cargar = useCallback(async () => {
    setLoading(true)
    try {
      const { config: c } = await leerApi("/api/catalogo/config")
      setConfig(c)
      setSlug(c.slug)
      setTitulo(c.titulo ?? "")
      setDescripcion(c.descripcion ?? "")
      setColorPrimary(c.color_primary ?? "#2563eb")
      setWhatsapp(c.whatsapp ?? "")
      setBannerUrl(c.banner_url ?? null)
      setActivo(c.activo)
      setReservaHoras(String(c.reserva_horas ?? 48))
      setMaxUnidades(String(c.max_unidades_por_producto ?? 20))
      setTrustBadges(Array.isArray(c.trust_badges) ? c.trust_badges : [])
      setErrorCarga(null)
    } catch (err) {
      setErrorCarga(err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void cargar()
  }, [cargar])

  useEffect(() => {
    if (typeof activoExterno === "boolean") setActivo(activoExterno)
  }, [activoExterno])

  /** Guarda en el acto un cambio puntual, sin tocar lo que está a medio editar en el formulario. */
  const guardarParcial = async (cambios: Partial<Pick<CatalogoConfig, "banner_url" | "activo">>) => {
    const res = await fetch("/api/catalogo/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cambios),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.config) throw new Error(data?.error || "No se pudo guardar")
    setConfig(data.config)
    onConfigChange?.(data.config, data.url)
  }

  // La portada se guarda apenas sube: antes quedaba solo en pantalla hasta
  // tocar "Guardar" al final del formulario y parecía que no se había cambiado.
  const handleBannerUpload = async (file: File) => {
    setUploadingBanner(true)
    try {
      const nueva = await subirImagenCatalogo(file, "banner")
      await guardarParcial({ banner_url: nueva })
      setBannerUrl(nueva)
      toast.success("Foto de portada actualizada")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo subir la foto de portada")
    } finally {
      setUploadingBanner(false)
    }
  }

  const handleBannerRemove = async () => {
    setUploadingBanner(true)
    try {
      await guardarParcial({ banner_url: null })
      setBannerUrl(null)
      toast.success("Foto de portada quitada")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo quitar la foto de portada")
    } finally {
      setUploadingBanner(false)
    }
  }

  const handleToggleActivo = async (valor: boolean) => {
    setActivo(valor)
    setSavingActivo(true)
    try {
      await guardarParcial({ activo: valor })
      toast.success(valor ? "Catálogo publicado" : "Catálogo desactivado")
    } catch (err) {
      setActivo(!valor)
      toast.error(err instanceof Error ? err.message : "No se pudo guardar")
    } finally {
      setSavingActivo(false)
    }
  }

  const handleSave = async () => {
    const horas = Number(reservaHoras)
    if (!Number.isInteger(horas) || horas < 1 || horas > 720) {
      toast.error("La reserva de stock debe ser un número entero de horas entre 1 y 720")
      return
    }
    const unidades = Number(maxUnidades)
    if (!Number.isInteger(unidades) || unidades < 1 || unidades > 9999) {
      toast.error("El máximo por producto debe ser un número entero entre 1 y 9999")
      return
    }
    setSaving(true)
    try {
      const payload = {
        slug: slug.trim(),
        titulo: titulo.trim() || null,
        descripcion: descripcion.trim() || null,
        color_primary: colorPrimary,
        whatsapp: whatsapp.trim() || null,
        banner_url: bannerUrl,
        trust_badges: trustBadges.filter((b) => b.label.trim().length > 0).slice(0, MAX_TRUST_BADGES),
        activo,
        // Antes de aplicar la migración 337 la columna no existe: no se manda,
        // para no romper el guardado de los demás campos.
        ...(typeof config?.reserva_horas === "number" && { reserva_horas: horas }),
        // Igual con la 436.
        ...(typeof config?.max_unidades_por_producto === "number" && { max_unidades_por_producto: unidades }),
      }
      const res = await fetch("/api/catalogo/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Error")
      setConfig(data.config)
      onConfigChange?.(data.config, data.url)
      toast.success("Cambios guardados")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al guardar")
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <div className="h-40 bg-muted rounded-md animate-pulse" />
  }

  // Sin los datos guardados el formulario saldría vacío: quien lo complete de nuevo pisaría el resto.
  if (errorCarga != null) {
    return <ErrorDeCarga que="los datos de tu tienda" error={errorCarga} onReintentar={cargar} />
  }

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Mi tienda</CardTitle>
          <CardDescription>Personalizá cómo ven tu catálogo los clientes.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between p-3 rounded-md border bg-muted/30">
            <div className="flex items-start gap-3">
              {activo ? (
                <CheckCircle2 className="h-5 w-5 text-success-text mt-0.5" />
              ) : (
                <AlertCircle className="h-5 w-5 text-warning-text mt-0.5" />
              )}
              <div>
                <Label htmlFor="activo" className="font-medium">
                  {activo ? "Catálogo público activo" : "Catálogo desactivado"}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {activo
                    ? "Cualquiera con el link puede ver tu catálogo."
                    : "Activalo para compartirlo con tus clientes."}
                </p>
              </div>
            </div>
            <Switch id="activo" checked={activo} disabled={savingActivo} onCheckedChange={handleToggleActivo} />
          </div>

          {soloWhatsapp && (
            <div className="flex items-start gap-3 p-3 rounded-md border border-warning/40 bg-warning/10">
              <AlertCircle className="h-5 w-5 text-warning-text mt-0.5 shrink-0" />
              <p className="text-xs text-warning-text">
                En tu plan actual los pedidos del catálogo llegan solo por WhatsApp: no se registran como
                presupuesto ni reservan stock. Cargá tu WhatsApp más abajo, sin él tus clientes no pueden hacer
                pedidos. Con un plan que incluya presupuestos online los pedidos quedan registrados.{" "}
                <Link href="/configuracion/billing?plan=profesional" className="font-medium underline">
                  Ver planes
                </Link>
              </p>
            </div>
          )}

          <div>
            <Label htmlFor="slug">Dirección web del catálogo</Label>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-sm text-muted-foreground whitespace-nowrap">/catalogo/</span>
              <Input
                id="slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
                maxLength={50}
                pattern="[a-z0-9][a-z0-9-]*[a-z0-9]"
              />
            </div>
            <p className="text-xs text-muted-foreground mt-1">Solo letras minúsculas, números y guiones.</p>
          </div>

          <div>
            <Label htmlFor="titulo">Título</Label>
            <Input id="titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={120} placeholder="Ej: Servicios técnicos" />
          </div>

          <div>
            <Label htmlFor="desc">Descripción</Label>
            <Textarea id="desc" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} rows={3} maxLength={500} />
          </div>

          <div>
            <Label>Foto de portada</Label>
            <p className="text-xs text-muted-foreground">
              Es lo primero que ven tus clientes. Puede ser el frente del local, tus productos o tu logo.
            </p>
            <div className="mt-1.5 flex flex-col gap-2">
              <div className="relative aspect-[3/1] bg-muted rounded-md overflow-hidden border flex items-center justify-center">
                {bannerUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={bannerUrl} alt="Foto de portada del catálogo" className="w-full h-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-muted-foreground">
                    <ImagePlus className="h-8 w-8" />
                    <span className="text-xs">Todavía no hay foto de portada</span>
                  </div>
                )}
                {uploadingBanner && (
                  <div className="absolute inset-0 flex items-center justify-center gap-2 bg-background/70 text-sm" role="status">
                    <AroCarga className="h-4 w-4" /> Guardando…
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <FotoPicker
                  onFiles={(files) => handleBannerUpload(files[0])}
                  loading={uploadingBanner}
                  labelElegir={bannerUrl ? "Cambiar foto" : "Elegir foto"}
                />
                {bannerUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleBannerRemove}
                    disabled={uploadingBanner}
                    className="gap-1.5 text-destructive-text"
                  >
                    <Trash2 className="h-4 w-4" />
                    Quitar
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Se guarda sola al elegirla. Queda mejor una foto apaisada (más ancha que alta).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="color">Color principal</Label>
              <div className="flex gap-2 mt-1">
                <Input
                  id="color"
                  type="color"
                  value={colorPrimary}
                  onChange={(e) => setColorPrimary(e.target.value)}
                  className="h-10 w-14 p-1"
                />
                <Input
                  aria-label="Código del color principal"
                  value={colorPrimary}
                  onChange={(e) => setColorPrimary(e.target.value)}
                  className="flex-1 font-mono"
                  maxLength={7}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="wapp">WhatsApp para recibir pedidos</Label>
              <Input
                id="wapp"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="+5491112345678"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="reserva-horas">Reserva de stock (horas)</Label>
            <Input
              id="reserva-horas"
              type="number"
              inputMode="numeric"
              min={1}
              max={720}
              step={1}
              value={reservaHoras}
              onChange={(e) => setReservaHoras(e.target.value)}
              className="mt-1 w-32"
            />
            <p className="text-xs text-muted-foreground mt-1">
              Los pedidos pendientes liberan el stock reservado pasado este tiempo (entre 1 y 720 horas).
              El pedido sigue en tus presupuestos.
            </p>
          </div>

          <div>
            <Label htmlFor="max-unidades">Máximo por producto en cada pedido</Label>
            <Input
              id="max-unidades"
              type="number"
              inputMode="numeric"
              min={1}
              max={9999}
              step={1}
              value={maxUnidades}
              onChange={(e) => setMaxUnidades(e.target.value)}
              className="mt-1 w-32"
            />
            <p className="text-xs text-muted-foreground mt-1">
              Evita que un solo pedido reserve todo tu stock. Para cantidades mayores, el cliente te escribe.
            </p>
          </div>

          <div className="pt-2 border-t">
            <div className="flex items-center justify-between mb-1.5">
              <Label>Sellos de confianza</Label>
              <span className="text-xs text-muted-foreground">{trustBadges.length}/{MAX_TRUST_BADGES}</span>
            </div>
            <p className="text-xs text-muted-foreground mb-3">
              Frases cortas que se muestran arriba del catálogo, por ejemplo envíos, garantía o medios de pago.
            </p>
            <div className="space-y-2">
              {trustBadges.map((b, i) => {
                const Icon = TRUST_ICON_MAP[b.icon] ?? CheckCircle2
                return (
                  <div key={i} className="flex items-center gap-2">
                    <select
                      value={b.icon}
                      onChange={(e) =>
                        setTrustBadges((prev) =>
                          prev.map((x, j) => (j === i ? { ...x, icon: e.target.value as TrustBadgeIcon } : x))
                        )
                      }
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      aria-label={`Ícono del sello ${i + 1}`}
                    >
                      {TRUST_ICON_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                    <div className="flex items-center gap-2 flex-1 min-w-0 rounded-md border bg-background px-2">
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <Input
                        value={b.label}
                        onChange={(e) =>
                          setTrustBadges((prev) =>
                            prev.map((x, j) => (j === i ? { ...x, label: e.target.value } : x))
                          )
                        }
                        maxLength={30}
                        placeholder="Ej: Envío a todo el país"
                        aria-label={`Texto del sello ${i + 1}`}
                        className="border-0 shadow-none focus-visible:ring-0 h-9 px-1"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setTrustBadges((prev) => prev.filter((_, j) => j !== i))}
                      aria-label={`Quitar sello ${i + 1}`}
                    >
                      <X className="h-4 w-4 text-destructive-text" />
                    </Button>
                  </div>
                )
              })}
              {trustBadges.length < MAX_TRUST_BADGES && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setTrustBadges((prev) => [...prev, { icon: "truck", label: "" }])}
                  className="gap-1.5"
                >
                  <Plus className="h-4 w-4" />
                  Agregar sello
                </Button>
              )}
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button onClick={handleSave} disabled={saving} className="gap-1.5">
              {saving ? <AroCarga className="h-4 w-4" /> : <Save className="h-4 w-4" />}
              Guardar
            </Button>
          </div>
        </CardContent>
      </Card>

      <div>
        <CatalogoStatsCard />
      </div>
    </div>
  )
}

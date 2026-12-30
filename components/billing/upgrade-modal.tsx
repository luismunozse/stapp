"use client"

import { useCallback, useState, useEffect } from "react"
import Image from "next/image"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Check, Crown, Shield, Zap, Globe } from "lucide-react"
import { cn } from "@/lib/utils"
import { useModal } from "@/contexts/modal-context"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

type PaymentMethod = "mercadopago" | "creem"

interface UpgradeModalProps {
  open: boolean
  onClose: () => void
  /** Slug del plan seleccionado. Default: 'profesional' */
  planSlug?: string
  /**
   * Modo de cobro con el que abre el modal. El default es "unico" a propósito
   * (ver abajo). Se pasa "automatico" solo cuando el taller ya eligió adherirse
   * antes de abrirlo — desde el plan vigente —, así que preseleccionarlo no
   * empuja nada: refleja la decisión que ya tomó.
   */
  modoCobroInicial?: "unico" | "automatico"
  /** Ya tiene el plan y paga el período que sigue. */
  renovando?: boolean
}

export function UpgradeModal({
  open,
  onClose,
  planSlug = "profesional",
  modoCobroInicial = "unico",
  renovando = false,
}: UpgradeModalProps) {
  const { showError } = useModal()
  const [billingPeriod, setBillingPeriod] = useState<"MONTHLY" | "YEARLY">("MONTHLY")
  // Pago único es el DEFAULT a proposito: el debito automatico es una
  // autorizacion permanente sobre el medio de pago del taller, y que venga
  // preseleccionada empuja a darla sin decidirlo. Ver spec §3.2.
  const [modoCobro, setModoCobro] = useState<"unico" | "automatico">(modoCobroInicial)
  const [loading, setLoading] = useState(false)
  const [errorPrecios, setErrorPrecios] = useState<unknown>(null)
  const [planName, setPlanName] = useState("Profesional")
  const [pricesArs, setPricesArs] = useState({ MONTHLY: 19999, YEARLY: 149999 })
  const [pricesUsd, setPricesUsd] = useState({ MONTHLY: 14, YEARLY: 107 })
  // Creem (USD) se ofrece solo si el servidor dice que está configurado y el
  // plan tiene producto en Creem para los dos períodos. Si no, el modal es
  // como antes: MercadoPago en pesos, sin selector.
  const [creemDisponible, setCreemDisponible] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("mercadopago")

  // El modal queda montado entre aperturas: sin este reseteo, el modo elegido
  // la vez anterior sigue puesto al reabrirlo y el default deliberado deja de
  // aplicar. Las dependencias son el flag de apertura y una prop estable, así
  // que no puede pisar lo que el usuario elija con el modal ya abierto.
  useEffect(() => {
    if (open) {
      setModoCobro(modoCobroInicial)
      setPaymentMethod("mercadopago")
    }
  }, [open, modoCobroInicial])

  const leerPrecios = useCallback(() => {
    return leerApi("/api/subscriptions")
      .then((data) => {
        setErrorPrecios(null)
        // Primero intentar buscar por slug exacto
        const plansList: any[] = data.plans || []
        let targetPlan = plansList.find((p) => p.slug === planSlug)
        // Fallback: cualquier PREMIUM (compat pre-migración)
        if (!targetPlan) {
          targetPlan = plansList.find((p) => p.tipo === "PREMIUM")
        }
        if (targetPlan) {
          if (targetPlan.nombre) setPlanName(targetPlan.nombre)
          setPricesArs({
            MONTHLY: Number(targetPlan.precio_mensual),
            YEARLY: Number(targetPlan.precio_anual),
          })
          if (Number(targetPlan.precio_mensual_usd) > 0 && Number(targetPlan.precio_anual_usd) > 0) {
            setPricesUsd({
              MONTHLY: Number(targetPlan.precio_mensual_usd),
              YEARLY: Number(targetPlan.precio_anual_usd),
            })
          }
        }
        setCreemDisponible(
          data.creemDisponible === true &&
            !!targetPlan?.creem_product_id_monthly &&
            !!targetPlan?.creem_product_id_yearly &&
            Number(targetPlan?.precio_mensual_usd) > 0 &&
            Number(targetPlan?.precio_anual_usd) > 0
        )
      })
      .catch(setErrorPrecios)
  }, [planSlug])

  useEffect(() => {
    if (open) void leerPrecios()
  }, [open, leerPrecios])

  const formatPriceArs = (price: number) => {
    return price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  }

  const enUsd = creemDisponible && paymentMethod === "creem"
  const currentPrices = enUsd ? pricesUsd : pricesArs
  const currencySymbol = enUsd ? "USD $" : "$"

  const monthlySavings = Math.round(
    ((currentPrices.MONTHLY * 12 - currentPrices.YEARLY) / (currentPrices.MONTHLY * 12)) * 100
  )

  const formatPriceUsd = (price: number) =>
    price.toLocaleString("es-AR", { minimumFractionDigits: 0, maximumFractionDigits: 2 })

  const formatCurrentPrice = enUsd ? formatPriceUsd : formatPriceArs
  // En pesos el precio mensual del anual se redondea a entero; en USD se
  // muestran centavos (107/12 = 8,92, no 9).
  const anualPorMes = enUsd
    ? Math.round((currentPrices.YEARLY / 12) * 100) / 100
    : Math.round(currentPrices.YEARLY / 12)

  const openPaymentUrl = async (url: string) => {
    try {
      const { Capacitor } = await import("@capacitor/core")
      if (Capacitor.isNativePlatform()) {
        const { Browser } = await import("@capacitor/browser")
        await Browser.open({ url })
      } else {
        window.location.href = url
      }
    } catch {
      window.location.href = url
    }
  }

  const handleUpgrade = async () => {
    setLoading(true)
    try {
      if (enUsd) {
        // Creem cobra la suscripción con su propia recurrencia: no hay modo de cobro.
        const response = await fetch("/api/creem/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ billingPeriod, planSlug }),
        })
        const data = await response.json()
        if (data.checkoutUrl) {
          await openPaymentUrl(data.checkoutUrl)
        } else {
          throw new Error(data.error || "No se pudo iniciar el pago")
        }
        return
      }

      const ruta =
        modoCobro === "automatico"
          ? "/api/mercadopago/preapproval"
          : "/api/mercadopago/preference"

      const response = await fetch(ruta, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billingPeriod, planSlug }),
      })

      const data = await response.json()

      if (data.initPoint) {
        await openPaymentUrl(data.initPoint)
      } else {
        throw new Error(data.error || "No se pudo iniciar el pago")
      }
    } catch (error) {
      console.error("Error starting checkout:", error)
      await showError("Error al iniciar el proceso de pago. Intentá de nuevo.")
    } finally {
      setLoading(false)
    }
  }

  const features = [
    { icon: Zap, text: "Órdenes ILIMITADAS (vs 30)" },
    { icon: Zap, text: "Clientes ILIMITADOS (vs 200)" },
    { icon: Zap, text: "Técnicos y vendedores ilimitados" },
    { icon: Zap, text: "Notificaciones WhatsApp automáticas" },
    { icon: Zap, text: "Reportes avanzados (rentabilidad, etc.)" },
    { icon: Zap, text: "Importación y exportación masiva" },
    { icon: Zap, text: "Logo personalizado en órdenes" },
    { icon: Zap, text: "Cuenta corriente clientes" },
    { icon: Zap, text: "Garantías y firma digital" },
    { icon: Zap, text: "Almacenamiento 5GB" },
    { icon: Zap, text: "Soporte prioritario" },
  ]

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-[calc(100vw-1rem)] sm:max-w-[540px] p-4 sm:p-0 gap-0 overflow-hidden max-h-[90dvh] overflow-y-auto">
        {/* Header con gradiente */}
        <div className="bg-gradient-to-br from-primary/10 via-primary/5 to-transparent px-6 pt-6 pb-4">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-primary/10">
                <Crown className="h-5 w-5 text-primary" />
              </div>
              <DialogTitle className="text-xl">
                {renovando ? "Renovar" : "Activar"} plan {planName}
              </DialogTitle>
            </div>
            <DialogDescription className="text-sm">
              {renovando
                ? "Si todavía no venció, lo nuevo empieza cuando termina lo que ya pagaste."
                : "Desbloqueá todo el potencial de STApp"}
            </DialogDescription>
          </DialogHeader>
        </div>

        {errorPrecios ? (
          // Sin los precios reales no se ofrece pagar: los de arriba son de relleno.
          <div className="px-6 pb-6">
            <ErrorDeCarga que="los precios" error={errorPrecios} onReintentar={() => void leerPrecios()} />
          </div>
        ) : (
        <div className="px-6 pb-6 space-y-5">
          {creemDisponible ? (
            <div className="space-y-2.5">
              <p className="text-sm font-medium text-muted-foreground uppercase tracking-wide">
                Medio de pago
              </p>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  aria-pressed={paymentMethod === "mercadopago"}
                  onClick={() => setPaymentMethod("mercadopago")}
                  className={cn(
                    "relative p-4 rounded-xl border-2 text-center transition-all duration-200",
                    paymentMethod === "mercadopago"
                      ? "border-primary bg-primary/5 shadow-sm shadow-primary/10"
                      : "border-border hover:border-muted-foreground/30 hover:bg-muted/50"
                  )}
                >
                  <Image
                    src="/Mercado_Pago.svg.png"
                    alt="MercadoPago"
                    width={80}
                    height={22}
                    className="mx-auto mb-2"
                  />
                  <div className="text-sm font-semibold">Argentina</div>
                  <div className="text-xs text-muted-foreground">Pesos (ARS)</div>
                </button>
                <button
                  type="button"
                  aria-pressed={paymentMethod === "creem"}
                  onClick={() => setPaymentMethod("creem")}
                  className={cn(
                    "relative p-4 rounded-xl border-2 text-center transition-all duration-200",
                    paymentMethod === "creem"
                      ? "border-primary bg-primary/5 shadow-sm shadow-primary/10"
                      : "border-border hover:border-muted-foreground/30 hover:bg-muted/50"
                  )}
                >
                  <div className="flex justify-center mb-2">
                    <Globe className="h-6 w-6 text-blue-500" />
                  </div>
                  <div className="text-sm font-semibold">Otros países</div>
                  <div className="text-xs text-muted-foreground">Tarjeta, en dólares (USD)</div>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-xl border p-3">
              <Image src="/Mercado_Pago.svg.png" alt="MercadoPago" width={80} height={22} />
              <span className="text-sm text-muted-foreground">Pagás con MercadoPago, en pesos argentinos.</span>
            </div>
          )}

          {/* Período de facturación */}
          <div className="space-y-2.5">
            <p className="text-sm font-medium text-muted-foreground uppercase tracking-wide">
              Período de facturación
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                aria-pressed={billingPeriod === "MONTHLY"}
                onClick={() => setBillingPeriod("MONTHLY")}
                className={cn(
                  "relative p-4 rounded-xl border-2 text-left transition-all duration-200",
                  billingPeriod === "MONTHLY"
                    ? "border-primary bg-primary/5 shadow-sm shadow-primary/10"
                    : "border-border hover:border-muted-foreground/30 hover:bg-muted/50"
                )}
              >
                <div className="text-xs font-medium text-muted-foreground mb-1">Mensual</div>
                <div className="text-2xl font-bold tracking-tight">
                  {currencySymbol}{formatCurrentPrice(currentPrices.MONTHLY)}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">por mes</div>
              </button>
              <button
                type="button"
                aria-pressed={billingPeriod === "YEARLY"}
                onClick={() => setBillingPeriod("YEARLY")}
                className={cn(
                  "relative p-4 rounded-xl border-2 text-left transition-all duration-200",
                  billingPeriod === "YEARLY"
                    ? "border-primary bg-primary/5 shadow-sm shadow-primary/10"
                    : "border-border hover:border-muted-foreground/30 hover:bg-muted/50"
                )}
              >
                <div className="absolute -top-2.5 -right-2 bg-success text-success-foreground text-xs font-bold px-2 py-0.5 rounded-full shadow-sm">
                  AHORRA {monthlySavings}%
                </div>
                <div className="text-xs font-medium text-muted-foreground mb-1">Anual</div>
                <div className="text-2xl font-bold tracking-tight">
                  {currencySymbol}{formatCurrentPrice(anualPorMes)}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  por mes <span className="text-muted-foreground">({currencySymbol}{formatCurrentPrice(currentPrices.YEARLY)}/año)</span>
                </div>
              </button>
            </div>
          </div>

          {/* Features compactas */}
          <div className="bg-muted/40 rounded-xl p-4">
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              {features.map(({ text }) => (
                <div key={text} className="flex items-center gap-2 text-sm">
                  <Check className="h-3.5 w-3.5 text-success-text flex-shrink-0" />
                  <span className="text-muted-foreground">{text}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Modo de cobro (solo MercadoPago: Creem tiene su propia recurrencia) */}
          {enUsd ? (
            <p className="text-xs text-muted-foreground">
              Se cobra automáticamente cada {billingPeriod === "YEARLY" ? "año" : "mes"} con tu tarjeta. Lo cancelás cuando quieras.
            </p>
          ) : (
            <div className="space-y-2">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="modo-cobro"
                  value="unico"
                  checked={modoCobro === "unico"}
                  onChange={() => setModoCobro("unico")}
                  className="mt-1"
                />
                <span className="text-sm">
                  <span className="font-medium">Pago único</span>
                  <span className="block text-xs text-muted-foreground">
                    Pagás este mes. Cuando venza, lo renovás vos.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="modo-cobro"
                  value="automatico"
                  checked={modoCobro === "automatico"}
                  onChange={() => setModoCobro("automatico")}
                  className="mt-1"
                />
                <span className="text-sm">
                  <span className="font-medium">Débito automático</span>
                  <span className="block text-xs text-muted-foreground">
                    Se cobra solo todos los meses. Lo cancelás cuando quieras.
                  </span>
                </span>
              </label>
            </div>
          )}

          {/* Botón de acción */}
          <Button
            className="w-full h-12 text-base font-semibold"
            size="lg"
            onClick={handleUpgrade}
            disabled={loading}
          >
            {loading ? (
              <>
                <AroCarga className="h-4 w-4 mr-2" />
                Procesando...
              </>
            ) : (
              <>
                Continuar al pago — {currencySymbol}
                {formatCurrentPrice(billingPeriod === "YEARLY" ? currentPrices.YEARLY : currentPrices.MONTHLY)}
                {billingPeriod === "YEARLY" ? "/año" : "/mes"}
              </>
            )}
          </Button>

          {/* Footer de confianza */}
          <div className="flex items-center justify-center gap-4 text-xs text-muted-foreground">
            <div className="flex items-center gap-1">
              <Shield className="h-3 w-3" />
              <span>Pago seguro</span>
            </div>
            <span aria-hidden="true">|</span>
            <span>Cancelá cuando quieras</span>
            <span aria-hidden="true">|</span>
            <span>Garantía 30 días</span>
          </div>
        </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

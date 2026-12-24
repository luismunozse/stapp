"use client"

import { useEffect } from "react"
import Image from "next/image"
import Link from "next/link"
import { captureUtmParams } from "@/lib/utm"
import { track } from "@/lib/analytics/track"
import { Button } from "@/components/ui/button"
import { ArrowRight, Check, CheckCircle2, MessageCircle } from "lucide-react"
import { NieveNavidad } from "@/components/shared/navidad"
import type { PlanPrices } from "@/lib/pricing"
import { LazyMotion, domAnimation, m, useReducedMotion } from "framer-motion"

// Formatea con separador de miles (igual que pricing-section): 12500 -> "12.500"
function formatThousands(price: number): string {
  return price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")
}

const WHATSAPP_DEMO_URL =
  "https://wa.me/5491169625733?text=" +
  encodeURIComponent("¡Hola! Quiero agendar una demo de STApp para mi taller.")

// ========================================
// FLOATING UI CARDS (mini-componentes reales del producto, no mockups)
// ========================================

function FloatingWhatsAppCard({ reduceMotion }: { reduceMotion: boolean | null }) {
  return (
    <m.div
      className="absolute -right-3 top-6 z-10 w-56 rounded-xl border bg-card p-3 shadow-xl shadow-primary/10 sm:-right-6 sm:top-10 sm:w-64"
      initial={{ opacity: 0, y: 12 }}
      animate={
        reduceMotion
          ? { opacity: 1, y: 0 }
          : { opacity: 1, y: [0, -6, 0] }
      }
      transition={
        reduceMotion
          ? { duration: 0.5, delay: 0.5 }
          : { opacity: { duration: 0.5, delay: 0.5 }, y: { duration: 5, repeat: Infinity, ease: "easeInOut", delay: 0.5 } }
      }
    >
      <div className="flex items-start gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#25D366]">
          <MessageCircle className="h-4 w-4 text-white" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-foreground">Aviso enviado a Juan</p>
          <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
            {"“Tu equipo está listo para retirar. ¡Te esperamos!”"}
          </p>
        </div>
      </div>
    </m.div>
  )
}

function FloatingCobroCard({ reduceMotion }: { reduceMotion: boolean | null }) {
  return (
    <m.div
      className="absolute -left-3 bottom-8 z-10 rounded-xl border bg-card p-3 shadow-xl shadow-primary/10 sm:-left-6 sm:bottom-12"
      initial={{ opacity: 0, y: 12 }}
      animate={
        reduceMotion
          ? { opacity: 1, y: 0 }
          : { opacity: 1, y: [0, 6, 0] }
      }
      transition={
        reduceMotion
          ? { duration: 0.5, delay: 0.7 }
          : { opacity: { duration: 0.5, delay: 0.7 }, y: { duration: 6, repeat: Infinity, ease: "easeInOut", delay: 0.7 } }
      }
    >
      <div className="flex items-center gap-2.5">
        <CheckCircle2 className="h-7 w-7 shrink-0 text-success-text" />
        <div>
          <p className="text-xs font-semibold text-foreground">Cobro registrado</p>
          <p className="text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">$45.000</span> · Orden #128
          </p>
        </div>
      </div>
    </m.div>
  )
}

// ========================================
// MAIN HERO
// ========================================

export function Hero({ prices }: { prices: PlanPrices }) {
  const reduceMotion = useReducedMotion()
  // Capturar UTM params de la URL al cargar la landing
  useEffect(() => { captureUtmParams() }, [])

  // El piso es el plan anual dividido 12: hay que decirlo y mostrar al lado lo
  // que sale pagando mes a mes.
  const porMesAnual = formatThousands(Math.round(prices.ars.yearly / 12))
  const porMes = formatThousands(prices.ars.monthly)

  return (
    <LazyMotion features={domAnimation}>
      <section className="relative overflow-hidden pt-24 pb-8 sm:pt-28 lg:pt-32 lg:pb-12">
        {/* Fondo: gradiente suave de marca, estilo tech limpio */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-primary/[0.05] via-background to-background"
        />
        <NieveNavidad />

        <div className="container relative mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr] lg:gap-10">
            {/* Columna izquierda: la transformación */}
            <div className="text-center lg:text-left">
              {/* El h1, el texto y los CTA se pintan sin animación de entrada:
                  son el LCP y no pueden esperar a que hidrate el JS. */}
              <h1 className="text-4xl font-bold tracking-tight text-balance text-foreground sm:text-5xl lg:text-6xl">
                Menos caos en tu taller.{" "}
                <span className="text-primary">Más plata a fin de mes.</span>
              </h1>

              <p className="mx-auto mt-6 max-w-xl text-lg text-muted-foreground sm:text-xl lg:mx-0">
                STApp ordena tus reparaciones, cobros y stock, y avisa solo a
                tus clientes por WhatsApp. Vos dedicate a reparar.
              </p>

              <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center lg:justify-start">
                <Button
                  asChild
                  size="lg"
                  className="group h-14 w-full rounded-full px-10 text-lg shadow-lg shadow-primary/25 transition-shadow hover:shadow-xl hover:shadow-primary/30 sm:w-auto"
                >
                  <Link
                    href="/registro?plan=profesional"
                    onClick={() => track("landing_cta_click", { cta: "hero_primary", label: "Probar gratis" })}
                  >
                    Probar gratis
                    <ArrowRight className="ml-2 h-5 w-5 transition-transform group-hover:translate-x-1" />
                  </Link>
                </Button>
                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className="h-14 w-full rounded-full px-8 text-lg sm:w-auto"
                >
                  <a
                    href={WHATSAPP_DEMO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => track("landing_cta_click", { cta: "hero_demo", label: "Agendar una demo" })}
                  >
                    Agendar una demo
                  </a>
                </Button>
              </div>
            </div>

            {/* Columna derecha: producto REAL + tarjetas UI flotantes */}
            <div
              id="demo"
              className="relative isolate mx-auto w-full max-w-xl scroll-mt-24 px-4 sm:px-6 lg:px-0"
            >
              {/* Glow suave detrás */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-8 -z-10 rounded-[2.5rem] bg-gradient-to-tr from-primary/25 via-primary/10 to-transparent blur-3xl"
              />

              <div className="overflow-hidden rounded-2xl border bg-card shadow-2xl shadow-primary/10">
                <Image
                  src="/screenshots/desktop/dashboard.png"
                  alt="Panel de STApp mostrando los ingresos del mes de un taller y sus órdenes pendientes"
                  width={1409}
                  height={912}
                  className="block h-auto w-full"
                  priority
                  sizes="(max-width: 1024px) 92vw, 620px"
                />
              </div>

              <FloatingWhatsAppCard reduceMotion={reduceMotion} />
              <FloatingCobroCard reduceMotion={reduceMotion} />
            </div>
          </div>
        </div>

        {/* Trust strip: solo hechos reales, debajo del hero */}
        <div className="container relative mx-auto mt-14 px-4 sm:px-6 lg:mt-16 lg:px-8">
          <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3 border-y py-5 text-sm text-muted-foreground">
            <span className="flex items-center gap-2">
              <Check className="h-4 w-4 text-primary" />
              30 días gratis
            </span>
            <span className="flex items-center gap-2">
              <Check className="h-4 w-4 text-primary" />
              Sin tarjeta de crédito
            </span>
            <span className="flex items-center gap-2">
              <Check className="h-4 w-4 shrink-0 text-primary" />
              <span>
                Desde <span className="font-semibold text-foreground">${porMesAnual}/mes</span> pagando el plan anual,
                o <span className="font-semibold text-foreground">${porMes}</span> mes a mes
              </span>
            </span>
            <span className="hidden items-center gap-2 sm:flex">
              <Check className="h-4 w-4 text-primary" />
              Soporte directo por WhatsApp
            </span>
          </div>
        </div>
      </section>
    </LazyMotion>
  )
}

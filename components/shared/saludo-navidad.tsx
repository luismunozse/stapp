"use client"

import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { IconButton } from "@/components/ui/icon-button"
import { GuirnaldaNavidad, NieveNavidad } from "@/components/shared/navidad"
import { cn } from "@/lib/utils"

// Saludo de Luis para la Navidad 2026. El vencimiento y el "ya lo leí" están en
// hooks/use-saludo-navidad.ts; las animaciones, en app/globals.css ("navidad").

/** Cerrado y con sello mientras está sin leer; abierto, con la tarjeta asomando, después. */
function SobreIcono({ pendiente }: { pendiente: boolean }) {
  if (pendiente) {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6">
        <rect x="1.5" y="4.5" width="21" height="15.5" rx="2.5" fill="#dc2626" />
        <path d="M1.9 18.7 9.6 12M22.1 18.7 14.4 12" stroke="#991b1b" />
        <path
          d="M1.8 6A2.5 2.5 0 0 1 4 4.5h16A2.5 2.5 0 0 1 22.2 6L13.3 13a2.1 2.1 0 0 1-2.6 0z"
          fill="#b91c1c"
        />
        <circle cx="12" cy="12.2" r="4.4" fill="#fde047" />
        <path d="M12 8.9l1 2.1 2.3.3-1.7 1.6.4 2.3-2-1.1-2 1.1.4-2.3-1.7-1.6 2.3-.3z" fill="#b45309" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <path d="M1.5 10.5 10.6 3a2.2 2.2 0 0 1 2.8 0l9.1 7.5z" fill="#991b1b" />
      <rect x="4.5" y="4.5" width="15" height="13" rx="1.2" fill="#fffbeb" stroke="#d6d3d1" strokeWidth=".5" />
      <path d="M12 6l2.2 3h-1.1l2 2.8H8.9l2-2.8H9.8z" fill="#15803d" />
      <path
        d="M1.5 10.5l9.2 6a2.4 2.4 0 0 0 2.6 0l9.2-6v9a2.5 2.5 0 0 1-2.5 2.5H4a2.5 2.5 0 0 1-2.5-2.5z"
        fill="#dc2626"
      />
    </svg>
  )
}

/** "escritorio" y "celular" son solo el ícono; "menu", una fila del menú del celular. */
export function SaludoNavidadBoton({
  variante,
  pendiente,
  onClick,
  className,
}: {
  variante: "escritorio" | "celular" | "menu"
  pendiente: boolean
  onClick: () => void
  className?: string
}) {
  const icono = (
    <span aria-hidden="true" className={cn("relative inline-flex", pendiente && "navidad-sobre")}>
      <SobreIcono pendiente={pendiente} />
      {pendiente && (
        <span className="absolute -right-1 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-emerald-500" />
      )}
    </span>
  )
  const datos = { "data-saludo": variante, "data-pendiente": pendiente || undefined }

  if (variante === "menu") {
    return (
      <Button
        type="button"
        variant="ghost"
        className={cn("h-11 w-full justify-start gap-3 px-2 font-medium", className)}
        onClick={onClick}
        {...datos}
      >
        {icono}
        Saludo de Navidad
      </Button>
    )
  }
  return (
    <IconButton
      type="button"
      label={pendiente ? "Abrir tu saludo de Navidad (sin leer)" : "Abrir tu saludo de Navidad"}
      className={cn(
        "rounded-full",
        variante === "celular" && "h-11 w-11",
        pendiente && "bg-red-500/10 hover:bg-red-500/20 dark:bg-red-500/20 dark:hover:bg-red-500/30",
        className
      )}
      onClick={onClick}
      {...datos}
    >
      {icono}
    </IconButton>
  )
}

/** Un taller con la luz prendida a la noche: los que se quedan un rato más. */
function EscenaTaller() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 448 184"
      preserveAspectRatio="xMidYMax slice"
      className="absolute inset-0 h-full w-full"
    >
      <defs>
        <linearGradient id="saludo-cielo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0b1b3f" />
          <stop offset="1" stopColor="#2f5aa8" />
        </linearGradient>
        <radialGradient id="saludo-luz">
          <stop offset="0" stopColor="#fde68a" stopOpacity=".55" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="448" height="184" fill="url(#saludo-cielo)" />
      <g fill="#fff" opacity=".75">
        <circle cx="52" cy="46" r="1.2" />
        <circle cx="118" cy="34" r="1" />
        <circle cx="196" cy="58" r="1.3" />
        <circle cx="262" cy="36" r="1" />
        <circle cx="296" cy="74" r="1.1" />
        <circle cx="404" cy="52" r="1.2" />
      </g>
      <path d="M0 136q70-30 150-10t150-8 148 6v60H0z" fill="#b9cdea" />
      <path d="M236 134l9-17 9 17zM380 126l8-16 8 16zM30 134l8-16 8 16z" fill="#3f6b74" />

      {/* Taller: alguien trabajando en la ventana y corona en la puerta */}
      <ellipse cx="138" cy="128" rx="96" ry="52" fill="url(#saludo-luz)" />
      <rect x="164" y="68" width="12" height="24" fill="#7c2d12" />
      <rect x="162" y="64" width="16" height="6" rx="3" fill="#fff" />
      <rect x="88" y="100" width="100" height="62" fill="#9a3412" />
      <path
        d="M78 104 98 78h80l20 26q-8 5-14 0-7 6-15 0-8 7-17 0-8 5-16 0-8 7-17 0-7 5-15 0-8 6-26 0z"
        fill="#fff"
      />
      <rect x="98" y="114" width="46" height="28" rx="2" fill="#fde68a" stroke="#431407" strokeWidth="2.5" />
      <path d="M131 114v6M118 137h20" stroke="#431407" strokeWidth="1.5" />
      <path d="M125 124a6 5 0 0 1 12 0z" fill="#b45309" />
      <circle cx="110" cy="126" r="4" fill="#431407" />
      <path d="M102 141a8 10 0 0 1 16 0z" fill="#431407" />
      <rect x="126" y="130" width="8" height="6" rx="1" fill="#1d4ed8" />
      <rect x="95" y="142" width="52" height="4" rx="2" fill="#fff" />
      <rect x="155" y="118" width="22" height="44" rx="1.5" fill="#431407" />
      <circle cx="173" cy="143" r="1.5" fill="#fde047" />
      <circle cx="166" cy="128" r="5" fill="none" stroke="#22c55e" strokeWidth="3" />
      <circle cx="166" cy="133" r="1.8" fill="#ef4444" />

      {/* Árbol, corrido para que en el celular la X no quede sobre la estrella */}
      <g transform="translate(-32)">
        <rect x="338" y="146" width="12" height="16" fill="#7c2d12" />
        <path d="M344 100l38 48q-38 9-76 0z" fill="#14532d" />
        <path d="M344 78l31 44q-31 8-62 0z" fill="#166534" />
        <path d="M344 56l23 40q-23 7-46 0z" fill="#15803d" />
        <path
          d="M344 42l3.7 7.6 8.3 1.2-6 5.9 1.4 8.3-7.4-3.9-7.4 3.9 1.4-8.3-6-5.9 8.3-1.2z"
          fill="#fde047"
        />
        <g className="navidad-luces">
          <circle cx="336" cy="84" r="3" fill="#f87171" />
          <circle cx="351" cy="90" r="3" fill="#fde047" />
          <circle cx="329" cy="112" r="3" fill="#60a5fa" />
          <circle cx="346" cy="116" r="3" fill="#f87171" />
          <circle cx="361" cy="110" r="3" fill="#fde047" />
          <circle cx="322" cy="140" r="3" fill="#fde047" />
          <circle cx="341" cy="144" r="3" fill="#60a5fa" />
          <circle cx="361" cy="139" r="3" fill="#f87171" />
        </g>
      </g>

      {/* La nieve de adelante se funde con la tarjeta */}
      <path d="M0 158q90-16 200-3t248-8v37H0z" className="fill-white dark:fill-slate-200" />
    </svg>
  )
}

// "Luis" en Nothing You Could Do (licencia OFL), como dibujo: no hace falta
// descargar una tipografía para una palabra.
const FIRMA_VIEWBOX = "-0.5 -75.1 188.7 77.5"
const FIRMA =
  "M2.8 -1.1Q1.3 -2.1 1.6 -4.3Q1.9 -6.5 2.9 -8.7Q4 -11.2 6 -14.3Q9.2 -20.2 11.7 -24.9Q14.2 -29.7 16.3 -33.9Q18.5 -38.1 20.4 -42Q22.4 -45.9 24.4 -50.2Q26.4 -54.5 28.5 -59.4Q30.7 -64.3 33.3 -70.5Q33.5 -70.9 33.9 -71.6Q34.4 -72.4 35 -72.8Q35.6 -73.2 36.3 -73.1Q37 -73 37.7 -71.7Q38.7 -69.7 37.8 -66.3Q37 -62.9 35 -58.5Q32.9 -54 30.1 -48.9Q27.3 -43.8 24.1 -38.5Q21 -33.2 18 -28Q14.9 -22.9 12.7 -18.4Q10.3 -13.9 9.1 -10.2Q7.9 -6.5 8.3 -4.4Q15.2 -3.7 22.3 -4.5Q29.3 -5.3 36.3 -6.4Q43.4 -7.5 50.4 -8.4Q57.5 -9.3 64.5 -8.8Q65.8 -9 66.7 -7.9Q67.6 -6.8 66.8 -5.6Q66.6 -5.6 66 -5.6Q65.3 -5.7 64.7 -5.7Q64 -5.7 63.3 -5.6Q62.7 -5.6 62.4 -5.6Q56.9 -5.1 49.6 -3.9Q42.3 -2.6 34.5 -1.6Q26.7 -0.5 18.9 0.1Q11.1 0.7 4.9 0Q4.8 0 4 -0.4Q3.1 -0.9 2.8 -1.1ZM110.5 -1.1Q107.8 -2.1 106.3 -3.9Q104.7 -5.7 103.8 -7.9Q102.9 -10.2 102.4 -12.7Q102 -15.1 101.6 -17.7Q100.7 -18.3 98.4 -16.6Q96.2 -14.8 93.3 -12.3Q90.3 -9.8 87 -7.1Q83.6 -4.4 80.5 -3.1Q77.3 -1.9 74.8 -2.6Q72.2 -3.4 70.7 -7.7Q70.2 -9.2 71 -12Q71.9 -14.8 73.5 -18.1Q75.2 -21.4 77.4 -24.9Q79.6 -28.5 81.7 -31.6Q83.8 -34.7 85.6 -36.9Q87.4 -39.1 88.4 -39.8Q90.6 -38.7 90.4 -36.5Q90.1 -34.3 88.6 -31.4Q87.1 -28.6 84.7 -25.4Q82.3 -22.2 80.2 -19Q78.1 -15.8 76.9 -12.9Q75.6 -10 76.2 -7.7Q78.3 -6.8 81.5 -8.6Q84.7 -10.4 88.3 -13.7Q92 -16.9 95.8 -21Q99.7 -25.2 103 -29.1Q106.3 -32.9 108.9 -35.8Q111.4 -38.8 112.6 -39.8Q114.7 -38.8 114.7 -36.6Q114.7 -34.4 113.5 -31.5Q112.4 -28.7 110.8 -25.4Q109.2 -22.2 108 -18.9Q106.8 -15.7 106.6 -12.8Q106.5 -9.9 108.2 -7.7L111.5 -3.8L121.4 -3.8Q122.1 -3.8 121.7 -3.2Q121.3 -2.6 120.6 -1.9Q119.8 -1.3 119 -0.6Q118.3 0 118.2 0Q115.6 0.5 114.1 0.1Q112.5 -0.2 110.5 -1.1ZM125.8 -1.1Q129.8 -14 133.1 -21.5Q136.3 -29.1 138.5 -32.1Q140.7 -35.2 141.5 -34.1Q142.3 -33 141.4 -28.6Q140.4 -24.2 137.4 -16.9Q134.5 -9.5 129.1 0Q128.3 0.3 127.3 0.1Q126.2 -0.1 125.8 -1.1ZM142.9 -48Q142.7 -48.5 142.7 -49.8Q142.7 -51.1 142.9 -51.4Q145.1 -52.1 146.3 -51.6Q147.5 -51 147.8 -49.9Q148.1 -48.7 147.7 -47.5Q147.4 -46.2 146.6 -45.6Q145.8 -44.9 144.8 -45.4Q143.8 -45.8 142.9 -48ZM152.3 -1.1Q151.2 -1.9 152.3 -3.2Q153.4 -4.5 155.9 -6Q158.4 -7.5 161.7 -9.2Q165 -10.8 168.1 -12.3Q171.2 -13.8 173.5 -14.9Q175.9 -16 176.6 -16.6Q179.8 -19.3 179.9 -21.1Q180.1 -22.9 178.3 -24.1Q176.6 -25.2 173.4 -25.8Q170.2 -26.5 166.8 -27Q163.5 -27.5 160.4 -28.1Q157.3 -28.7 155.8 -29.7Q154.2 -30.7 154.7 -32.3Q155.3 -33.9 159 -36.4Q160.3 -37.4 163 -39.3Q165.6 -41.1 168.7 -43.1Q171.8 -45 174.8 -46.6Q177.8 -48.1 179.9 -48.6Q181 -48.8 182.1 -48.4Q183.2 -48 183.9 -47.3Q184.6 -46.6 184.5 -45.7Q184.5 -44.8 183.2 -44.1Q177.6 -41 172.5 -38.3Q167.4 -35.5 162.2 -32Q161.9 -31.3 162.3 -30.7Q162.8 -30.1 163.4 -29.8Q173.7 -28.7 179 -26.8Q184.2 -24.8 185.6 -22.5Q187 -20.1 185.3 -17.5Q183.5 -14.8 180 -12.3Q176.6 -9.8 172.1 -7.5Q167.6 -5.3 163.4 -3.7Q159.3 -2.1 156.2 -1.4Q153 -0.6 152.3 -1.1Z"

export function SaludoNavidadVentana({
  abierto,
  onOpenChange,
}: {
  abierto: boolean
  onOpenChange: (abierto: boolean) => void
}) {
  return (
    <Dialog open={abierto} onOpenChange={onOpenChange}>
      <DialogContent mobileSheet={false} hideClose className="max-w-md gap-0 rounded-2xl p-0 pb-0 sm:rounded-2xl">
        <DialogTitle className="sr-only">Saludo de Navidad</DialogTitle>
        <div className="relative h-44 overflow-hidden rounded-t-2xl sm:h-48">
          <EscenaTaller />
          <NieveNavidad className="text-white/80 dark:text-white/80" />
          <GuirnaldaNavidad />
          <DialogClose
            aria-label="Cerrar saludo"
            className="absolute right-2 top-4 flex h-11 w-11 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </DialogClose>
        </div>
        <DialogDescription asChild className="text-base leading-relaxed text-foreground">
          <div className="space-y-4 px-6 pb-7 pt-4 sm:px-8">
            <p>
              Hoy quiero saludar a los que encuentran la falla que nadie encontraba, a los que explican tres veces lo
              mismo con paciencia y a los que se quedan un rato más para entregar a tiempo.
            </p>
            <p>Gracias por hacer tan bien su oficio y por sumar a STApp a su taller.</p>
            <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pt-1">
              <p className="text-2xl font-bold tracking-tight text-red-700 dark:text-red-400">¡Feliz Navidad! 🎄</p>
              <p>
                <span className="sr-only">Luis</span>
                <svg aria-hidden="true" viewBox={FIRMA_VIEWBOX} className="h-12 fill-primary">
                  <path d={FIRMA} />
                </svg>
              </p>
            </div>
          </div>
        </DialogDescription>
      </DialogContent>
    </Dialog>
  )
}

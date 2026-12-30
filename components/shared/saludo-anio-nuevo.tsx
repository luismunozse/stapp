"use client"

import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { IconButton } from "@/components/ui/icon-button"
import { STAppLogo } from "@/components/shared/stapp-logo"
import { cn } from "@/lib/utils"

// Saludo de STApp para el Año Nuevo 2027. Las fechas están en lib/anio-nuevo.ts,
// el "ya lo leí" en hooks/use-saludo-anio-nuevo.ts y las animaciones en
// app/globals.css ("anio-").

/** Cerrado y con sello mientras está sin leer; abierto, con la tarjeta asomando, después. */
function SobreIcono({ pendiente }: { pendiente: boolean }) {
  if (pendiente) {
    return (
      <svg viewBox="0 0 24 24" className="h-6 w-6">
        <rect x="1.5" y="4.5" width="21" height="15.5" rx="2.5" fill="#1d4ed8" />
        <path d="M1.9 18.7 9.6 12M22.1 18.7 14.4 12" stroke="#1e3a8a" />
        <path
          d="M1.8 6A2.5 2.5 0 0 1 4 4.5h16A2.5 2.5 0 0 1 22.2 6L13.3 13a2.1 2.1 0 0 1-2.6 0z"
          fill="#1e3a8a"
          stroke="#fbbf24"
          strokeWidth=".7"
        />
        <circle cx="12" cy="12.2" r="4.4" fill="#fde047" />
        <path d="M12 9.4v5.6M9.6 10.8l4.8 2.8M14.4 10.8l-4.8 2.8" stroke="#b45309" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6">
      <path d="M1.5 10.5 10.6 3a2.2 2.2 0 0 1 2.8 0l9.1 7.5z" fill="#1e3a8a" />
      <rect x="4.5" y="4.5" width="15" height="13" rx="1.2" fill="#fffbeb" stroke="#d6d3d1" strokeWidth=".5" />
      <path d="M12 6v6.4M9.2 7.6l5.6 3.2M14.8 7.6l-5.6 3.2" stroke="#d97706" strokeWidth="1.3" strokeLinecap="round" />
      <path
        d="M1.5 10.5l9.2 6a2.4 2.4 0 0 0 2.6 0l9.2-6v9a2.5 2.5 0 0 1-2.5 2.5H4a2.5 2.5 0 0 1-2.5-2.5z"
        fill="#1d4ed8"
      />
    </svg>
  )
}

/** "escritorio" y "celular" son solo el ícono; "menu", una fila del menú del celular. */
export function SaludoAnioNuevoBoton({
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
    <span aria-hidden="true" className={cn("relative inline-flex", pendiente && "anio-sobre")}>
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
        Saludo de Año Nuevo
      </Button>
    )
  }
  return (
    <IconButton
      type="button"
      label={pendiente ? "Abrir tu saludo de Año Nuevo (sin leer)" : "Abrir tu saludo de Año Nuevo"}
      className={cn(
        "rounded-full",
        variante === "celular" && "h-11 w-11",
        pendiente && "bg-amber-500/15 hover:bg-amber-500/25 dark:bg-amber-400/20 dark:hover:bg-amber-400/30",
        className
      )}
      onClick={onClick}
      {...datos}
    >
      {icono}
    </IconButton>
  )
}

const PUNTAS = 12
const punto = (radio: number, paso: number) => {
  const angulo = (paso * 2 * Math.PI) / PUNTAS
  return `${(radio * Math.cos(angulo)).toFixed(1)} ${(radio * Math.sin(angulo)).toFixed(1)}`
}
const rayos = (desde: number, hasta: number, corrimiento = 0) =>
  Array.from({ length: PUNTAS }, (_, i) => `M${punto(desde, i + corrimiento)}L${punto(hasta, i + corrimiento)}`).join("")

// [x, y, radio, color de afuera, color de adentro, segundo en que sale]
// Lejos del número y de la X; los de abajo quedan chicos, como a lo lejos.
const FUEGOS: [number, number, number, string, string, number][] = [
  [58, 62, 36, "#fcd34d", "#f87171", 1.15],
  [386, 104, 36, "#7dd3fc", "#f0abfc", 1.5],
  [268, 138, 20, "#f9a8d4", "#fde68a", 1.95],
  [22, 134, 19, "#86efac", "#fef9c3", 2.3],
  [330, 158, 16, "#fcd34d", "#fdba74", 2.65],
]

function FuegosArtificiales() {
  return (
    <g fill="none" strokeLinecap="round">
      {FUEGOS.map(([x, y, radio, afuera, adentro, sale]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path
            d="M0 0v14"
            stroke="#fde68a"
            strokeWidth="1.6"
            className="anio-cohete"
            style={{ animationDelay: `${sale}s`, "--subida": `${200 - y}px` } as React.CSSProperties}
          />
          <g className="anio-fuego" style={{ animationDelay: `${sale + 0.4}s` }}>
            <circle r={radio * 1.5} fill="url(#anio-destello)" />
            <path d={rayos(radio * 0.42, radio * 0.78)} stroke={afuera} strokeWidth="1.8" />
            <path d={rayos(radio * 0.18, radio * 0.5, 0.5)} stroke={adentro} strokeWidth="1.4" />
            {/* Un trazo de largo cero con punta redonda es un puntito. */}
            <path d={rayos(radio, radio)} stroke={afuera} strokeWidth="2.6" />
            <path d={rayos(radio * 0.72, radio * 0.72, 0.5)} stroke={adentro} strokeWidth="2" />
          </g>
        </g>
      ))}
    </g>
  )
}

/** El taller de la tarjeta de Navidad: esta vez salieron a la vereda a mirar el cielo. */
function EscenaTaller() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 448 232"
      preserveAspectRatio="xMidYMax slice"
      className="absolute inset-0 h-full w-full"
    >
      <defs>
        <linearGradient id="anio-cielo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#070d26" />
          <stop offset=".6" stopColor="#1a2a66" />
          <stop offset="1" stopColor="#4a4f9c" />
        </linearGradient>
        <radialGradient id="anio-luz">
          <stop offset="0" stopColor="#fde68a" stopOpacity=".45" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="anio-destello">
          <stop offset="0" stopColor="#fff7ed" stopOpacity=".32" />
          <stop offset="1" stopColor="#fff7ed" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="448" height="232" fill="url(#anio-cielo)" />
      <g fill="#fff" opacity=".7">
        <circle cx="116" cy="34" r="1" />
        <circle cx="172" cy="16" r="1.2" />
        <circle cx="236" cy="18" r="1" />
        <circle cx="330" cy="30" r="1.2" />
        <circle cx="342" cy="118" r="1" />
        <circle cx="210" cy="124" r="1.1" />
        <circle cx="16" cy="84" r="1.1" />
      </g>

      <FuegosArtificiales />

      {/* Barrio a lo lejos, con algunas ventanas prendidas */}
      <path
        d="M0 190h22v-14h26v20h28v12H0zM262 208v-24h26v-12h22v18h22v-26h28v20h20v-12h26v16h20v-10h22v30z"
        fill="#141c4a"
      />
      <path
        d="M8 184h4v4H8zM30 182h4v4h-4zM270 190h4v4h-4zM294 178h4v4h-4zM302 186h4v4h-4zM338 170h4v4h-4zM348 180h4v4h-4zM338 190h4v4h-4zM386 178h4v4h-4zM396 188h4v4h-4zM432 186h4v4h-4z"
        fill="#fcd34d"
        opacity=".8"
      />
      <path d="M0 206q110-8 224-3t224-1v30H0z" fill="#0b1130" />

      {/* Taller, con la luz prendida */}
      <g transform="translate(-6 46)">
        <ellipse cx="138" cy="130" rx="96" ry="46" fill="url(#anio-luz)" />
        <rect x="164" y="70" width="12" height="24" fill="#7c2d12" />
        <rect x="162" y="66" width="16" height="6" rx="2" fill="#431407" />
        <rect x="88" y="100" width="100" height="62" fill="#9a3412" />
        <path d="M78 105 98 78h80l20 27z" fill="#5b1f0c" />
        <path d="M78 105h120" stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="1.5 7" strokeLinecap="round" />
        <rect x="112" y="84" width="52" height="14" rx="2" fill="#fbbf24" />
        <text x="138" y="94.3" textAnchor="middle" fontSize="9.5" fontWeight="800" letterSpacing=".6" fill="#431407">
          TALLER
        </text>
        <rect x="98" y="114" width="46" height="28" rx="2" fill="#fde68a" stroke="#431407" strokeWidth="2.5" />
        <path d="M121 114v28M98 128h46" stroke="#431407" strokeWidth="1.5" />
        <rect x="95" y="142" width="52" height="4" rx="2" fill="#d6d3d1" />
        <rect x="155" y="118" width="22" height="44" rx="1.5" fill="#fde68a" stroke="#431407" strokeWidth="2.5" />
      </g>

      {/* Dos personas mirando: una festeja, la otra brinda */}
      <g fill="#05081c" stroke="#05081c" strokeLinecap="round">
        <circle cx="211" cy="184" r="4" stroke="none" />
        <path d="M206 210v-14q0-6 5-6t5 6v14z" stroke="none" />
        <path d="M207 194l-6-10M215 194l6-10" strokeWidth="2.6" fill="none" />
        <circle cx="238" cy="186" r="4" stroke="none" />
        <path d="M233 210v-12q0-6 5-6t5 6v12z" stroke="none" />
        <path d="M242 196l7-7M234 196l-2 8" strokeWidth="2.6" fill="none" />
        <path d="M247.5 183h4.5l-1 5h-2.5z" fill="#fde68a" stroke="none" />
      </g>
    </svg>
  )
}

export function SaludoAnioNuevoVentana({
  abierto,
  onOpenChange,
}: {
  abierto: boolean
  onOpenChange: (abierto: boolean) => void
}) {
  return (
    <Dialog open={abierto} onOpenChange={onOpenChange}>
      <DialogContent mobileSheet={false} hideClose className="max-w-md gap-0 rounded-2xl p-0 pb-0 sm:rounded-2xl">
        <div className="relative h-44 overflow-hidden rounded-t-2xl sm:h-56">
          <EscenaTaller />
          <p
            aria-hidden="true"
            className="anio-numero absolute inset-x-0 top-5 flex justify-center text-6xl font-extrabold leading-none tabular-nums text-amber-200 sm:top-7 sm:text-7xl"
          >
            202
            <span className="h-[1em] overflow-hidden">
              <span className="anio-rueda flex flex-col">
                <span>6</span>
                <span>7</span>
              </span>
            </span>
          </p>
          <DialogClose
            aria-label="Cerrar saludo"
            className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </DialogClose>
        </div>
        <div className="space-y-3 px-6 pb-5 pt-4 sm:space-y-4 sm:px-8 sm:pb-7 sm:pt-5">
          <DialogTitle className="text-xl font-bold tracking-tight">Gracias por elegir STApp</DialogTitle>
          <DialogDescription asChild className="text-base leading-normal text-foreground sm:leading-relaxed">
            <div className="space-y-3 sm:space-y-4">
              <p>
                Este año nos confiaron sus órdenes, sus clientes y las cuentas de su taller. Sabemos lo que eso vale y
                les agradecemos que nos hayan elegido para acompañarlos en el trabajo de todos los días.
              </p>
              <p>
                En 2027 vamos a seguir mejorando STApp para que cada día les resulte más simple. Les deseamos un año con
                salud, buen trabajo y tiempo para disfrutarlo.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-1">
                <p className="text-xl font-bold tracking-tight text-amber-700 sm:text-2xl dark:text-amber-300">¡Feliz 2027! 🎆</p>
                <STAppLogo size="md" />
              </div>
            </div>
          </DialogDescription>
        </div>
      </DialogContent>
    </Dialog>
  )
}

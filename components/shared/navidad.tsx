"use client"

import { cn } from "@/lib/utils"
import { useNavidad } from "@/hooks/use-navidad"

// Adornos de temporada. Los estilos y animaciones están en app/globals.css
// (buscar "navidad"). Todos son decorativos: sin clics y sin lector de pantalla.

/** Tira de luces a lo ancho del contenedor (que tiene que ser `relative` o `fixed`). */
export function GuirnaldaNavidad({ className }: { className?: string }) {
  if (!useNavidad()) return null
  return (
    <div
      aria-hidden="true"
      className={cn("navidad-guirnalda pointer-events-none absolute inset-x-0 top-0 h-3.5", className)}
    />
  )
}

// Fijos y no al azar: mismo dibujo en cada render.
// [posición %, tamaño px, duración s, desfase s]
const COPOS = [
  [3, 5, 14, -2], [9, 3, 19, -11], [15, 6, 12, -7], [22, 4, 17, -4],
  [28, 3, 21, -15], [35, 5, 13, -9], [41, 4, 18, -1], [48, 6, 15, -12],
  [54, 3, 20, -6], [60, 5, 14, -10], [67, 4, 16, -3], [73, 3, 22, -17],
  [79, 6, 13, -5], [85, 4, 18, -13], [91, 5, 15, -8], [97, 3, 20, -14],
]

/** Nieve suave de fondo; el contenido va por encima (`relative`). */
export function NieveNavidad({ className }: { className?: string }) {
  if (!useNavidad()) return null
  return (
    <div
      aria-hidden="true"
      className={cn(
        "navidad-nieve pointer-events-none absolute inset-0 overflow-hidden text-primary/25 dark:text-white/40",
        className
      )}
    >
      {COPOS.map(([left, size, duracion, desfase]) => (
        // La capa de alto completo es la que se mueve: translateY(100%) equivale
        // al alto del contenedor, sea cual sea.
        <span
          key={left}
          className="absolute inset-y-0"
          style={{ left: `${left}%`, animationDuration: `${duracion}s`, animationDelay: `${desfase}s` }}
        >
          <span className="block rounded-full bg-current" style={{ width: size, height: size }} />
        </span>
      ))}
    </div>
  )
}

/** Gorro sobre el teléfono del logo. Va dentro del svg de 48x48. */
export function GorroNavidad() {
  return (
    <g className="navidad-gorro">
      <path d="M13.5 12C15 5.5 20 1.5 26 2c5 .4 9 3.5 11.5 7.500L33 12Z" fill="#dc2626" />
      <path d="M26 2c5 .4 9 3.5 11.5 7.500L33 10C31 6.5 28.5 4 26 2Z" fill="#b91c1c" />
      <rect x="11" y="10.5" width="25" height="5" rx="2.5" fill="#fff" stroke="#cbd5e1" strokeWidth="0.6" />
      <circle cx="38.5" cy="10.5" r="3" fill="#fff" stroke="#cbd5e1" strokeWidth="0.6" />
    </g>
  )
}

/** Lucecitas sobre el marco del teléfono (coordenadas del teléfono). */
export function LucesNavidad() {
  return (
    <g className="navidad-luces">
      <circle cx="12" cy="17" r="1.6" fill="#fde047" />
      <circle cx="12" cy="25" r="1.6" fill="#f87171" />
      <circle cx="12" cy="33" r="1.6" fill="#4ade80" />
      <circle cx="36" cy="17" r="1.6" fill="#4ade80" />
      <circle cx="36" cy="25" r="1.6" fill="#fde047" />
      <circle cx="36" cy="33" r="1.6" fill="#f87171" />
    </g>
  )
}

"use client"

import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import { useNavidad } from "@/hooks/use-navidad"

// Fijos y no al azar: mismo dibujo en cada render. Los impares no van en el celular.
// [posición %, tamaño px, duración s, desfase s, ¿copo?] (sin copo = puntito)
const COPOS: [number, number, number, number, boolean][] = [
  [3, 12, 10, -2, true], [9, 5, 12, -7, false], [14, 4, 9, -5, false], [20, 13, 11, -9, true],
  [26, 5, 10, -1, false], [32, 11, 12, -6, true], [38, 14, 11, -4, true], [44, 4, 9, -8, false],
  [50, 5, 12, -10, false], [56, 12, 10, -3, true], [62, 11, 11, -7, true], [68, 5, 9, -2, false],
  [73, 4, 10, -6, false], [79, 13, 12, -11, true], [85, 12, 11, -1, true], [90, 5, 10, -8, false],
  [94, 4, 12, -4, false], [97, 11, 9, -6, true],
]

/**
 * Nevada en la franja de arriba del panel. Va en z negativo, detrás de todo el
 * contenido: por eso el contenedor del panel no puede tener fondo propio (lo
 * pinta el body). En el punto de venta no aparece, para no distraer al cobrar.
 */
export function NievePanelNavidad() {
  const navidad = useNavidad()
  const pathname = usePathname()
  if (!navidad || pathname === "/pos" || pathname?.startsWith("/pos/")) return null

  return (
    <div
      aria-hidden="true"
      className="navidad-nieve-panel pointer-events-none absolute inset-x-0 top-14 -z-10 h-60 overflow-hidden lg:top-0 print:hidden"
    >
      {COPOS.map(([left, size, duracion, desfase, copo], i) => (
        <span
          key={left}
          className={cn(
            "absolute inset-y-0",
            i % 2 === 1 && "hidden sm:block",
            // Son copos de adorno, no texto.
            // eslint-disable-next-line stapp/texto-con-transparencia
            i % 3 === 0 ? "text-sky-500/60 dark:text-white/70" : "text-primary/50 dark:text-primary/80"
          )}
          style={{ left: `${left}%`, animationDuration: `${duracion}s`, animationDelay: `${desfase}s` }}
        >
          {copo ? (
            // Seis puntas simples: un ícono con más detalle se empasta a este tamaño.
            <svg width={size} height={size} viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M6 1v10M1.7 3.5l8.6 5M10.3 3.5l-8.6 5" />
            </svg>
          ) : (
            <span className="block rounded-full bg-current" style={{ width: size, height: size }} />
          )}
        </span>
      ))}
    </div>
  )
}

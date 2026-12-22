import { cn } from "@/lib/utils"

/** Tilde que se dibuja solo al aparecer. Con movimiento reducido sale ya dibujado. */
export function TildeAnimado({ className, conCirculo = false }: { className?: string; conCirculo?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("h-5 w-5", className)}
    >
      {conCirculo && <circle cx="12" cy="12" r="10" opacity="0.35" />}
      <path
        className="tilde-dibujo"
        pathLength={1}
        d={conCirculo ? "m8 12.5 2.8 2.8L16.5 9" : "m4 12 5 5L20 6"}
      />
    </svg>
  )
}

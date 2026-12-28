import { useSyncExternalStore } from "react"
import { currentSubdomain } from "@/lib/current-subdomain"

const subscribe = () => () => {}

function inicioHref(): string {
  if (!currentSubdomain()) return "/"
  return `https://${process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"}/`
}

/**
 * Destino de «Volver al inicio» en las pantallas de acceso. En el subdominio de
 * un negocio, "/" sin sesión redirige a /login: la portada está en el dominio
 * raíz. El servidor y el primer render dan "/", así la hidratación coincide.
 */
export function useInicioHref(): string {
  return useSyncExternalStore(subscribe, inicioHref, () => "/")
}

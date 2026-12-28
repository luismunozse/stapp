// Subdominio del negocio según la URL del navegador; null en el dominio raíz.
export function currentSubdomain(): string | null {
  if (typeof window === "undefined") return null

  const host = window.location.hostname
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || "stapp.com.ar"
  const rootParts = rootDomain.split(".").length

  // Soporte para desarrollo local con .local
  if (host.endsWith(".local")) {
    const parts = host.split(".")
    if (parts.length >= 2 && parts[0] !== "stapp" && parts[0] !== "www") {
      return parts[0]
    }
    return null
  }

  const parts = host.split(".")
  if (parts.length <= rootParts) return null

  const subdomain = parts[0]
  if (subdomain === "www") return null

  return subdomain
}

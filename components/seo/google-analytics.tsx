"use client"

import { usePathname } from "next/navigation"
import Script from "next/script"

const isValidId = (id: string | undefined, prefix: string) =>
  !!id && id.startsWith(prefix) && !/X{3,}/i.test(id)

const GA_MEASUREMENT_ID = isValidId(process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID, "G-")
  ? process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID
  : undefined

const GOOGLE_ADS_ID = isValidId(process.env.NEXT_PUBLIC_GOOGLE_ADS_ID, "AW-")
  ? process.env.NEXT_PUBLIC_GOOGLE_ADS_ID
  : undefined

/**
 * Páginas que abren los clientes de los talleres, o cuya dirección lleva una clave: Google recibe la
 * dirección completa, así que ahí no se carga.
 */
const SIN_MEDICION = [
  "/seguimiento",
  "/cotizacion",
  "/catalogo",
  "/kiosco",
  "/subir-fotos",
  "/reset-password",
  "/verificar-email",
]

/**
 * Permiso inicial (Consent Mode v2), según lo que el visitante ya eligió en el aviso de cookies. Va
 * escrito a mano porque corre antes que el resto de la página.
 */
const PERMISO_INICIAL = `
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  (function () {
    var eleccion = null;
    try { eleccion = localStorage.getItem('cookie-consent'); } catch (e) {}
    var permiso = eleccion === 'rejected' || eleccion === 'essential' ? 'denied' : 'granted';
    gtag('consent', 'default', {
      analytics_storage: permiso,
      ad_storage: permiso,
      ad_user_data: permiso,
      ad_personalization: permiso,
      functionality_storage: 'granted',
      security_storage: 'granted',
    });
  })();
`

export function GoogleAnalytics() {
  const pathname = usePathname() ?? ""
  if (!GA_MEASUREMENT_ID && !GOOGLE_ADS_ID) return null
  if (SIN_MEDICION.some((ruta) => pathname === ruta || pathname.startsWith(`${ruta}/`))) return null

  // El src de gtag.js debe contener un ID real para que Google detecte la etiqueta.
  // Preferimos GA si existe; si no, usamos el ID de Google Ads.
  const primaryId = GA_MEASUREMENT_ID || GOOGLE_ADS_ID

  return (
    <>
      {/* Google Consent Mode v2 - debe ir ANTES de gtag.js */}
      <Script id="google-consent-mode" strategy="beforeInteractive">
        {PERMISO_INICIAL}
      </Script>

      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${primaryId}`}
        strategy="afterInteractive"
      />
      <Script id="google-analytics" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          ${GA_MEASUREMENT_ID ? `gtag('config', '${GA_MEASUREMENT_ID}', {
            page_title: document.title,
            page_location: window.location.href,
          });` : ''}
          ${GOOGLE_ADS_ID ? `gtag('config', '${GOOGLE_ADS_ID}');` : ''}
        `}
      </Script>
    </>
  )
}

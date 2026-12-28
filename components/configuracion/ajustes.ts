import type { ConfigTab } from "@/components/configuracion/config-tabs"
import { coincideComando, type NavItem } from "@/lib/navegacion"

/** Lo que un ajuste necesita para existir en esta organización (ver /api/configuracion/disponible). */
export type RequisitoAjuste = "arca" | "importaciones"

export type Ajuste = {
  id: string
  /** `{equipo}` se reemplaza por cómo llama el negocio a lo que repara. */
  titulo: string
  /** Cómo lo busca la gente. */
  palabras: string[]
  requiere?: RequisitoAjuste
} & ({ tab: ConfigTab; href?: undefined } | { href: string; tab?: undefined })

/**
 * Índice único de ajustes: lo usan el buscador de Configuración y la paleta
 * (Ctrl+K). Los que tienen `tab` son tarjetas de esa pestaña y llevan
 * `{...ancla(id)}` en la pantalla; el resto son pantallas propias.
 */
export const AJUSTES: Ajuste[] = [
  { id: "logo", titulo: "Logo de la empresa", tab: "empresa", palabras: ["logotipo", "imagen", "marca"] },
  { id: "datos", titulo: "Datos de la empresa", tab: "empresa", palabras: ["nombre del negocio", "teléfono", "dirección", "ciudad", "provincia", "código postal"] },
  { id: "pais", titulo: "País", tab: "empresa", palabras: ["argentina"] },
  { id: "moneda-local", titulo: "Moneda", tab: "empresa", palabras: ["pesos", "ars", "símbolo"] },
  { id: "zona-horaria", titulo: "Zona horaria", tab: "empresa", palabras: ["hora", "horarios", "reloj"] },
  { id: "modulos", titulo: "Módulos opcionales", tab: "empresa", palabras: ["agenda", "turnos", "variantes", "pos"] },
  { id: "caja", titulo: "Caja y punto de venta", tab: "empresa", palabras: ["exigir caja abierta", "pos", "mostrador"] },
  { id: "ingresos", titulo: "Resumen de ingresos", tab: "empresa", palabras: ["solo servicios", "ganancia"] },

  { id: "iva", titulo: "IVA", tab: "facturacion", palabras: ["impuestos", "tasas", "régimen", "monotributo", "exento", "redondeo", "efectivo"] },
  { id: "arca", titulo: "Facturación electrónica (ARCA)", tab: "facturacion", palabras: ["afip", "factura", "cae", "certificado", "clave fiscal", "punto de venta"], requiere: "arca" },
  { id: "fiscales", titulo: "Datos fiscales y de cobro", tab: "facturacion", palabras: ["cuit", "cbu", "alias", "transferencia", "ingresos brutos", "domicilio fiscal", "medios de pago", "plazo de pago", "remito"] },

  { id: "presupuestos", titulo: "Presupuestos", tab: "comprobantes", palabras: ["validez", "anticipo", "seña", "plazo de retiro", "abandono", "términos y condiciones"] },
  { id: "garantias", titulo: "Garantías", tab: "comprobantes", palabras: ["días de garantía", "vencimiento", "exclusiones"] },
  { id: "danos", titulo: "Estado físico en la recepción", tab: "comprobantes", palabras: ["daños", "golpes", "rayones"] },
  { id: "recepcion", titulo: "Comprobante de recepción", tab: "comprobantes", palabras: ["orden de ingreso", "hoja", "papel", "a4", "a5", "a6", "tamaño", "firma", "términos y condiciones", "pdf"] },
  { id: "termico", titulo: "Comprobante térmico (impresora)", tab: "comprobantes", palabras: ["impresora", "ticket", "imprimir", "términos y condiciones"] },

  { id: "comisiones", titulo: "Comisiones", tab: "comisiones", palabras: ["porcentaje", "técnicos", "recepción", "sueldo"] },
  { id: "moneda", titulo: "Moneda extranjera", tab: "moneda", palabras: ["dólar", "dólares", "usd", "euro", "cotización", "blue"] },
  { id: "avisos", titulo: "Avisos", tab: "avisos", palabras: ["notificaciones", "email", "correo", "recordatorio", "stock bajo", "avisar al cliente"] },
  { id: "seguridad", titulo: "Verificación en dos pasos", tab: "seguridad", palabras: ["seguridad", "2fa", "código", "contraseña", "cookies"] },

  { id: "checklist", titulo: "Checklist", href: "/configuracion/checklist", palabras: ["ingreso", "preguntas", "revisión"] },
  { id: "tipos-dispositivo", titulo: "Tipos de {equipo}", href: "/configuracion/tipos-dispositivo", palabras: ["dispositivos", "campos", "accesorios", "imei"] },
  { id: "etiquetas", titulo: "Etiquetas térmicas", href: "/configuracion/label-templates", palabras: ["impresora", "zebra", "código de barras", "zpl", "epl"] },
  { id: "kiosco", titulo: "Modo kiosco", href: "/configuracion/kiosco", palabras: ["pantalla", "televisor", "tv", "estado de las órdenes"] },
  { id: "vocabulario", titulo: "Vocabulario", href: "/configuracion/vocabulario", palabras: ["palabras", "términos", "rubro"] },
  { id: "roles", titulo: "Roles y permisos", href: "/configuracion/roles", palabras: ["equipo", "usuarios", "empleados", "técnicos", "vendedores", "invitar"] },
  { id: "horarios", titulo: "Horario de trabajo de cada técnico", href: "/tecnicos", palabras: ["horarios", "días laborales", "agenda"] },
  { id: "categorias-gasto", titulo: "Categorías de gasto", href: "/configuracion/categorias-gasto", palabras: ["gastos"] },
  { id: "gastos-recurrentes", titulo: "Gastos recurrentes", href: "/configuracion/gastos-recurrentes", palabras: ["gastos fijos", "alquiler", "sueldos"] },
  { id: "recargos", titulo: "Recargos por método de pago", href: "/configuracion/recargos-metodo", palabras: ["tarjeta", "cuotas", "interés", "descuento"] },
  { id: "whatsapp", titulo: "WhatsApp Business", href: "/configuracion/whatsapp", palabras: ["conectar", "qr", "teléfono"] },
  { id: "plantillas-whatsapp", titulo: "Plantillas de WhatsApp", href: "/configuracion/plantillas-whatsapp", palabras: ["mensajes", "textos"] },
  { id: "sucursales", titulo: "Sucursales", href: "/configuracion/sucursales", palabras: ["locales", "direcciones"] },
  { id: "depositos", titulo: "Depósitos", href: "/configuracion/depositos", palabras: ["stock", "transferencias"] },
  { id: "importaciones", titulo: "Importaciones", href: "/configuracion/importaciones", palabras: ["excel", "csv", "planilla", "importar"], requiere: "importaciones" },
  { id: "mis-datos", titulo: "Descargar mis datos", href: "/configuracion/mis-datos", palabras: ["exportar", "respaldo", "backup", "copia de seguridad", "fotos", "bajar", "zip"] },
  { id: "plan", titulo: "Mi plan", href: "/configuracion/billing", palabras: ["suscripción", "pagar", "profesional", "cancelar"] },
]

/** ¿Coincide con lo escrito? Mismo criterio que la paleta: sin tildes ni mayúsculas. */
export function coincideAjuste(ajuste: Ajuste, consulta: string): boolean {
  return coincideComando({ label: ajuste.titulo, keywords: ajuste.palabras } as NavItem, consulta)
}

const PREFIJO_ANCLA = "ajuste-"

/** Props de la tarjeta de un ajuste, para poder llegar hasta ella. */
export function ancla(id: string) {
  return { id: `${PREFIJO_ANCLA}${id}`, className: "scroll-mt-32 rounded-lg" }
}

export function hrefDeAjuste(ajuste: Ajuste): string {
  return ajuste.tab ? `/configuracion?tab=${ajuste.tab}#${PREFIJO_ANCLA}${ajuste.id}` : ajuste.href
}

/** Pide a la pantalla de Configuración que muestre un ajuste (detail: el ajuste). */
export const MOSTRAR_AJUSTE_EVENT = "stapp:mostrar-ajuste"

/**
 * Si ya estamos en /configuracion cambia de pestaña sin navegar y devuelve true.
 * Con router.push la pestaña no cambiaba: Next no se entera de su replaceState.
 */
export function mostrarAjusteAca(ajuste: Ajuste): boolean {
  if (!ajuste.tab || window.location.pathname !== "/configuracion") return false
  window.dispatchEvent(new CustomEvent<Ajuste>(MOSTRAR_AJUSTE_EVENT, { detail: ajuste }))
  return true
}

/** Lleva la vista a la tarjeta y la marca un momento. `id` es el del elemento. */
export function resaltarAncla(id: string) {
  if (!id.startsWith(PREFIJO_ANCLA)) return
  const tarjeta = document.getElementById(id)
  if (!tarjeta) return
  tarjeta.scrollIntoView?.({ block: "start" })
  tarjeta.tabIndex = -1
  tarjeta.focus({ preventScroll: true })
  const marca = ["ring-2", "ring-primary", "ring-offset-2", "ring-offset-background"]
  tarjeta.classList.add(...marca)
  setTimeout(() => tarjeta.classList.remove(...marca), 2000)
}

export const anclaDeAjuste = (ajuste: Ajuste) => `${PREFIJO_ANCLA}${ajuste.id}`

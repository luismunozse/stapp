"use client"

import { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { useModal } from "@/contexts/modal-context"
import { toast } from "sonner"
import {
  ArrowLeft,
  Keyboard,
  Monitor,
  ShoppingCart,
  Package,
  Printer,
  Unplug,
  AlertTriangle,
  RotateCcw,
  MoreVertical,
  Check,
  ShoppingBag,
  X,
} from "lucide-react"
import Link from "next/link"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { PosProductSearch, type PosProductSearchRef, type ResultadoLectura, type VentaSucursalInfo } from "./pos-product-search"
import { PosCart } from "./pos-cart"
import { PosCheckoutDialog } from "./pos-checkout-dialog"
import { PosHeldSales } from "./pos-held-sales"
import { PosVentaExito } from "./pos-venta-exito"
import { PosDevolucionSearch, type VentaForDevolucion } from "./pos-devolucion-search"
import { DevolucionForm } from "@/components/ventas/devolucion-form"
import { usePosShortcuts } from "./use-pos-shortcuts"
import { useBarcodeScanner } from "./use-barcode-scanner"
import { useThermalPrinter } from "./use-thermal-printer"
import { BarcodeScanner } from "@/components/inventario/barcode-scanner"
import { useCurrency } from "@/contexts/currency-context"
import { generateTicketCommands } from "@/lib/escpos"
import { emitirComprobanteArca } from "@/lib/facturacion/emitir-comprobante-client"
import { ajustarPaginaImpresion } from "@/lib/print-fit-page"
import { buildTicketHTML } from "./ticket-html"
import type {
  PosCartItem,
  PosCliente,
  HeldSale,
  InventarioResult,
  DescuentoConfig,
  DescuentoVenta,
  FiscalConfig,
  CobroMostrador,
  ClaveCobro,
} from "./pos-types"
import { firmaVenta } from "./pos-payload"
import {
  borrarCarrito,
  claveDeCarrito,
  guardarCarrito,
  leerCarrito,
  ventaRegistradaCon,
} from "./pos-carrito-guardado"
import { EMPTY_CLIENT, nextLineId, computeVentaTotals, resolveDiasGarantia } from "./pos-types"
import { lineasPedidoACarrito, type LineaPedido, type PedidoEnCobro } from "./pos-pedido"
import { Input } from "@/components/ui/input"
import {
  buildVentaContext,
  renderVentaMessageCorto,
  type VentaForTemplate,
} from "@/lib/whatsapp/plantillas-venta"
import { generateWhatsAppUrl } from "@/lib/notifications/whatsapp-templates"
import { useOffline } from "@/contexts/offline-context"
import { useSession } from "next-auth/react"
import { useMoneda } from "@/hooks/use-moneda"
import type { ResultadoTipoCambio } from "@/lib/currency/tipo-cambio"
import { ChipCotizacion } from "@/components/moneda/chip-cotizacion"
import { convertirALocal, unidadRedondeo } from "@/lib/currency/convert"
import { aplicarCotizacionLineas, mensajeNoVendible, motivoNoVendible } from "@/lib/currency/venta-divisa"
import { formatDivisa } from "@/lib/currency/formato-divisa"
import { motivoCorto, reconvertirApartada } from "./pos-divisa"
import { MENSAJE_CAJA_CERRADA } from "@/lib/caja/mensajes"
import { MOTIVO_MAYORISTA, descuentoAlCambiarCliente } from "@/lib/precios"

const HELD_SALES_KEY = "pos_held_sales"
const ESPERA_MAXIMA_LECTURA_MS = 10_000
const MONEDA_CARGANDO = "Cargando la cotización, probá de nuevo en un instante."

// Module-scope cache for notif config (rarely changes; avoid refetch on every POS mount).
let cachedNotifConfig: { data: any; ts: number } | null = null
const NOTIF_CONFIG_CACHE_MS = 60 * 60 * 1000 // 1h

function loadHeldSales(): HeldSale[] {
  try {
    const raw = localStorage.getItem(HELD_SALES_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function saveHeldSales(sales: HeldSale[]) {
  localStorage.setItem(HELD_SALES_KEY, JSON.stringify(sales))
}

type MobileTab = "products" | "cart"

export function PosTerminal() {
  const router = useRouter()
  const { formatPrice, pais, timezone } = useCurrency()
  const { confirm, showSuccess, showError } = useModal()
  const { isOnline } = useOffline()
  const { data: session, status: estadoSesion } = useSession()
  // Las devoluciones son solo de ADMIN en la API: a otros roles el botón les
  // terminaba en un 403.
  const isAdmin = session?.user?.role === "ADMIN"
  // El buscador está montado dos veces (escritorio y mobile); con un solo ref
  // ganaba el de mobile y en escritorio F4 o "volver a buscar" enfocaban un
  // input oculto.
  const searchDesktopRef = useRef<PosProductSearchRef>(null)
  const searchMobileRef = useRef<PosProductSearchRef>(null)
  const buscador = useCallback((): PosProductSearchRef | null => {
    const esEscritorio =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(min-width: 1024px)").matches
    return esEscritorio
      ? searchDesktopRef.current ?? searchMobileRef.current
      : searchMobileRef.current ?? searchDesktopRef.current
  }, [])

  // Cart state
  const [cartItems, setCartItems] = useState<PosCartItem[]>([])
  // Espejo del carrito para leerlo fuera de los setState (tope de stock al escanear).
  // En el commit y no después: la lectura siguiente puede llegar enseguida.
  const cartItemsRef = useRef<PosCartItem[]>([])
  useLayoutEffect(() => {
    cartItemsRef.current = cartItems
  }, [cartItems])
  const [cliente, setCliente] = useState<PosCliente>({ ...EMPTY_CLIENT })
  // Pedido del catálogo que se está cobrando (llega como /pos?pedido=<id>).
  const [pedidoEnCobro, setPedidoEnCobro] = useState<PedidoEnCobro | null>(null)
  const [claveCobro, setClaveCobro] = useState<ClaveCobro | null>(null)
  // Hasta que no se leyó lo guardado no se escribe: el carrito vacío del montaje lo borraría.
  const claveGuardado = claveDeCarrito(session?.user)
  const [carritoListo, setCarritoListo] = useState(false)
  const carritoAsalvo = useRef(false)

  // Multimoneda: la cotización en uso del carrito (`tcCarrito`) arranca con la del hook y se
  // reemplaza cuando el hook trae otra o el servidor responde 409 COTIZACION_CAMBIO. Cada cambio
  // reconvierte las líneas en divisa. Con la función apagada el hook no pide la cotización.
  const { config: configMoneda, tipoCambio, error: errorMoneda, tipoCambioError, fijarTipoCambio } = useMoneda()
  // Con la función habilitada y la cotización todavía en camino (sin dato ni error), tampoco se
  // decide: rechazar la línea por "sin cotización" sería falso.
  const tipoCambioCargando = configMoneda?.habilitada === true && tipoCambio === undefined && !tipoCambioError
  // Sin config ni error todavía: la decisión sobre una línea en divisa se posterga (no se rechaza).
  const monedaCargando = (!configMoneda && !errorMoneda) || tipoCambioCargando
  const unidadConversion = configMoneda ? unidadRedondeo(configMoneda.redondeoConversion, configMoneda.monedaLocal) : 0
  const tcHook = tipoCambio?.disponible ? tipoCambio.valor : null
  const [tcCarrito, setTcCarrito] = useState<number | null>(tcHook)
  const cambiarCotizacion = useCallback((nueva: number, unidad: number) => {
    setTcCarrito(nueva)
    setCartItems((items) => aplicarCotizacionLineas(items, nueva, unidad))
  }, [])
  // El hook trajo otra cotización (o cambió la unidad de redondeo): se adopta durante el render,
  // sin un efecto, como cualquier estado que se ajusta a un valor que cambió.
  const [monedaVista, setMonedaVista] = useState({ tc: tcHook, unidad: unidadConversion })
  if (monedaVista.tc !== tcHook || monedaVista.unidad !== unidadConversion) {
    setMonedaVista({ tc: tcHook, unidad: unidadConversion })
    const tc = monedaVista.tc !== tcHook && tcHook !== null ? tcHook : tcCarrito
    if (tc !== null) cambiarCotizacion(tc, unidadConversion)
  }
  // 409 COTIZACION_CAMBIO: además de reconvertir, la cotización del servidor pasa al cache del
  // hook para que el chip muestre la misma que usan las líneas (si no, quedaba la vieja).
  const onCotizacionCambiada = useCallback(
    (nueva: number, resultado?: ResultadoTipoCambio) => {
      cambiarCotizacion(nueva, unidadConversion)
      if (resultado) void fijarTipoCambio(resultado)
    },
    [cambiarCotizacion, unidadConversion, fijarTipoCambio]
  )
  // Lo que necesita `addProduct` se lee de un ref: el escaneo lo llama después de un fetch y una
  // closure vieja convertiría con la cotización del momento del escaneo, no la vigente.
  const monedaRef = useRef({ config: configMoneda, tipoCambio, cargando: monedaCargando, tc: tcCarrito ?? tcHook, unidad: unidadConversion })
  useEffect(() => {
    monedaRef.current = { config: configMoneda, tipoCambio, cargando: monedaCargando, tc: tcCarrito ?? tcHook, unidad: unidadConversion }
  })

  const noVendible = useMemo(
    () => (p: InventarioResult): string | null => {
      if (!p.moneda) return null
      const motivo = motivoNoVendible(p.moneda, configMoneda, tipoCambio)
      return motivo ? motivoCorto(motivo, p.moneda) : null
    },
    [configMoneda, tipoCambio]
  )
  const [showClienteSearch, setShowClienteSearch] = useState(false)
  const [descuentoGlobal, setDescuentoGlobal] = useState<DescuentoVenta | null>(null)
  const [descuentoMotivo, setDescuentoMotivo] = useState("")

  // UI state
  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [heldSalesOpen, setHeldSalesOpen] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [heldSales, setHeldSales] = useState<HeldSale[]>([])
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [successData, setSuccessData] = useState<any>(null)
  // Efectivo recibido + vuelto de la venta del overlay (viene del checkout, no de la API)
  const [successCobro, setSuccessCobro] = useState<CobroMostrador | null>(null)
  // Item 3: last sale persists after overlay is dismissed so "Reimprimir" stays available
  const [lastSaleData, setLastSaleData] = useState<any>(null)
  const [plantillaCorta, setPlantillaCorta] = useState<string | undefined>(undefined)

  // Item 1: hold-sale note dialog
  const [holdNoteOpen, setHoldNoteOpen] = useState(false)
  const [holdNote, setHoldNote] = useState("")
  const holdNoteRef = useRef<HTMLInputElement>(null)

  // Item 5: scan feedback
  const [scanSuccess, setScanSuccess] = useState<{ nombre: string } | null>(null)
  const scanSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Una lectura puede responder después de salir del POS: ahí ya no agrega ni avisa nada.
  const montado = useRef(false)
  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
      if (scanSuccessTimerRef.current) clearTimeout(scanSuccessTimerRef.current)
    }
  }, [])
  const [fiscal, setFiscal] = useState<FiscalConfig | null>(null)
  const [orgGarantiaDefault, setOrgGarantiaDefault] = useState<number>(0)

  // Sucursal the current sale will actually draw stock from — resolved server-side
  // (search/route.ts, scope=venta) so it always matches the ventas write path, even
  // when an ADMIN has "todas las sucursales" selected. Drives the cart's "selling
  // from" indicator.
  const [ventaSucursal, setVentaSucursal] = useState<VentaSucursalInfo | null>(null)
  const handleVentaSucursal = useCallback((info: VentaSucursalInfo) => {
    setVentaSucursal(info)
  }, [])

  // Facturación electrónica: emitir comprobante desde el overlay de venta exitosa
  const [facturacionDisponible, setFacturacionDisponible] = useState(false)
  const [emitiendoFE, setEmitiendoFE] = useState(false)
  const [comprobanteFE, setComprobanteFE] = useState<any>(null)
  const [errorFE, setErrorFE] = useState<string | null>(null)

  // Devolucion (return) flow
  const [devolucionOpen, setDevolucionOpen] = useState(false)
  const [devolucionVenta, setDevolucionVenta] = useState<VentaForDevolucion | null>(null)

  // Fetch fiscal config, org warranty default y disponibilidad de facturación
  // electrónica on mount (una sola llamada, se reutiliza para todo).
  //
  // /api/configuracion/operativa y no /api/configuracion: esa es solo ADMIN, y
  // un VENDEDOR recibía 403 que acá se tragaba en silencio. El POS seguía con
  // fiscal = null (EXENTO, sin redondeo) y en una org con IVA aditivo cobraba
  // un total que el server rechazaba. Si la config no carga no se cobra: un
  // total calculado sin ella no coincide con el del server.
  const [configEstado, setConfigEstado] = useState<"cargando" | "ok" | "error">("cargando")
  // El taller decide: agrupado por defecto; si la config no carga tampoco se desagrupa.
  const [agruparVariantes, setAgruparVariantes] = useState(true)
  // Exigir caja abierta para vender (migración 450). Quien manda es POST /api/ventas;
  // acá solo se evita armar el cobro para que lo rechacen.
  const [exigeCajaAbierta, setExigeCajaAbierta] = useState(false)
  useEffect(() => {
    fetch("/api/configuracion/operativa")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      })
      .then((data) => {
        setFiscal({
          regimen: data.ivaRegimen ?? "EXENTO",
          // Sin tasa en la respuesta no se inventa una: cobrar la alicuota
          // argentina en una org de otro pais es peor que no discriminar IVA.
          tasa: data.ivaTasa ?? 0,
          redondeoEfectivo: data.redondeoEfectivo ?? 0,
        })
        setOrgGarantiaDefault(Number(data.garantiaDiasDefault) || 0)
        setFacturacionDisponible(!!data.facturacionElectronicaDisponible)
        setAgruparVariantes(data.posAgrupaVariantes !== false)
        setExigeCajaAbierta(data.posExigeCajaAbierta === true)
        setConfigEstado("ok")
      })
      .catch((err) => {
        console.error("[pos] No se pudo cargar la configuración operativa:", err)
        setConfigEstado("error")
      })
  }, [])


  useEffect(() => {
    let cancelled = false
    const now = Date.now()
    const fresh = cachedNotifConfig && now - cachedNotifConfig.ts < NOTIF_CONFIG_CACHE_MS

    if (fresh && cachedNotifConfig?.data?.plantillasWhatsapp?.venta_comprobante_corto) {
      setPlantillaCorta(cachedNotifConfig.data.plantillasWhatsapp.venta_comprobante_corto)
      return
    }

    fetch("/api/notificaciones/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) cachedNotifConfig = { data, ts: Date.now() }
        if (!cancelled && data?.plantillasWhatsapp?.venta_comprobante_corto) {
          setPlantillaCorta(data.plantillasWhatsapp.venta_comprobante_corto)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Caja session awareness: a cash sale made with no open caja session falls
  // outside any arqueo window, so the cash never shows up in the cash-register
  // reconciliation. We surface a banner (soft nudge) when no session is open.
  // null = still checking; re-checks on window focus so it clears after opening.
  const [cajaAbierta, setCajaAbierta] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    const check = () => {
      fetch("/api/caja/sesiones?current=true")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          // Sin respuesta no se sabe: queda lo último que se leyó. Si la caja es
          // obligatoria, la venta igual la frena el servidor.
          if (!cancelled && data) setCajaAbierta(!!data.sesion)
        })
        .catch(() => {})
    }
    check()
    const onFocus = () => check()
    window.addEventListener("focus", onFocus)
    return () => {
      cancelled = true
      window.removeEventListener("focus", onFocus)
    }
  }, [])

  const checkoutBloqueo: string | undefined = !isOnline
    ? "Sin conexión — no se puede cobrar"
    : configEstado === "cargando"
      ? "Cargando la configuración del negocio…"
      : configEstado === "error"
        ? "No se pudo cargar la configuración del negocio (IVA, redondeo). Recargá la página para cobrar."
        : exigeCajaAbierta && cajaAbierta === false
          ? MENSAJE_CAJA_CERRADA
          : undefined
  const abrirCobro = () => {
    if (cartItems.length > 0 && !checkoutBloqueo) setCheckoutOpen(true)
  }

  // Mobile tab state
  const [mobileTab, setMobileTab] = useState<MobileTab>("products")

  // Thermal printer
  const printer = useThermalPrinter()
  const [printing, setPrinting] = useState(false)
  // Cómo salió el ticket de la venta en pantalla (null = no se mandó a la térmica).
  const [ticketImpreso, setTicketImpreso] = useState<boolean | null>(null)

  // Printer width setting (58mm or 80mm)
  type PrinterWidth = 58 | 80
  const [printerWidth, setPrinterWidth] = useState<PrinterWidth>(() => {
    if (typeof window === "undefined") return 58
    const saved = localStorage.getItem("pos_printer_width")
    return saved === "80" ? 80 : 58
  })
  const handleSetPrinterWidth = (w: PrinterWidth) => {
    setPrinterWidth(w)
    localStorage.setItem("pos_printer_width", String(w))
  }

  // Etiqueta del botón de impresora: se usa tanto para el texto visible (oculto
  // en mobile vía `hidden sm:inline`) como para su aria-label, así el nombre
  // accesible no queda pisado por el `title` (más largo/distinto) en ningún
  // ancho de pantalla.
  const printerLabel = printer.connecting
    ? "Conectando..."
    : printer.connected
      ? (printer.device?.name?.substring(0, 15) ?? "Impresora")
      : "Impresora"

  // Computed values
  const cartCount = cartItems.reduce((sum, i) => sum + i.cantidad, 0)
  const cartTotal = computeVentaTotals(cartItems, descuentoGlobal, fiscal).total

  // Load held sales from localStorage + sync entre tabs.
  // storage event no dispara en la tab que originó el cambio: cubre el caso
  // de tener POS abierto en dos tabs y que ambas vean el mismo set.
  useEffect(() => {
    setHeldSales(loadHeldSales())
    const onStorage = (e: StorageEvent) => {
      if (e.key !== HELD_SALES_KEY) return
      setHeldSales(loadHeldSales())
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  // Auto-switch to cart on mobile when first item is added
  const prevCartCount = useRef(0)
  useEffect(() => {
    if (cartCount > 0 && prevCartCount.current === 0) {
      // Don't auto-switch, let the user stay on products to keep adding
    }
    prevCartCount.current = cartCount
  }, [cartCount])

  // --- Cart operations ---
  /** Devuelve false si el producto no se puede vender ahora (ya avisó por qué). */
  const addProduct = useCallback((product: InventarioResult): boolean => {
    let precio = { precioUnitario: product.precioVenta } as Pick<PosCartItem, "precioUnitario" | "moneda" | "precioOrigen">
    if (product.moneda) {
      const { config, tipoCambio: tcActual, cargando, tc, unidad } = monedaRef.current
      if (cargando) {
        void showError(MONEDA_CARGANDO)
        return false
      }
      const motivo = motivoNoVendible(product.moneda, config, tcActual)
      if (motivo || tc === null) {
        void showError(mensajeNoVendible(motivo ?? "SIN_COTIZACION", product.nombre, product.moneda))
        return false
      }
      precio = {
        moneda: product.moneda,
        precioOrigen: product.precioVenta,
        precioUnitario: convertirALocal(product.precioVenta, tc, unidad),
      }
    }
    setCartItems((prev) => {
      const existing = prev.find((item) => item.inventarioId === product.id)
      if (existing) {
        if (existing.cantidad >= product.stock) return prev
        return prev.map((item) =>
          item.lineId === existing.lineId
            ? { ...item, cantidad: item.cantidad + 1, stockDisponible: product.stock }
            : item
        )
      }
      return [
        ...prev,
        {
          lineId: nextLineId(),
          inventarioId: product.id,
          codigo: product.codigo,
          nombre: product.nombre,
          ...precio,
          cantidad: 1,
          stockDisponible: product.stock,
          diasGarantia: resolveDiasGarantia(product.diasGarantiaDefault, orgGarantiaDefault),
          trackeaSeries: product.trackeaSeries ?? false,
          serieIds: [],
          ivaTasa: product.ivaTasa ?? null,
        },
      ]
    })
    return true
  }, [orgGarantiaDefault, showError])

  const addManualProduct = useCallback((product: { nombre: string; precioUnitario: number; costo?: number }) => {
    setCartItems((prev) => [
      ...prev,
      {
        lineId: nextLineId(),
        inventarioId: null,
        codigo: "",
        nombre: product.nombre,
        precioUnitario: product.precioUnitario,
        cantidad: 1,
        stockDisponible: 999,
        diasGarantia: 0,
        trackeaSeries: false,
        serieIds: [],
        costo: product.costo,
      },
    ])
  }, [])

  const updateQuantity = useCallback((lineId: string, delta: number) => {
    setCartItems((prev) =>
      prev
        .map((item) => {
          if (item.lineId !== lineId) return item
          const newQty = item.cantidad + delta
          if (newQty <= 0) return null
          if (item.inventarioId && newQty > item.stockDisponible) return item
          return { ...item, cantidad: newQty, serieIds: item.trackeaSeries ? [] : item.serieIds }
        })
        .filter(Boolean) as PosCartItem[]
    )
  }, [])

  /** El cliente mayorista trae su descuento general; el que se cargó a mano no se toca. */
  const elegirCliente = useCallback((nuevo: PosCliente, descuentoPct = 0) => {
    setCliente(nuevo)
    // Un pedido del catálogo ya tiene su total acordado.
    if (pedidoEnCobro) return
    const accion = descuentoAlCambiarCliente({
      pct: descuentoPct,
      hayDescuento: descuentoGlobal !== null,
      esDelCliente: descuentoGlobal?.origen === "CLIENTE",
    })
    if (accion === "poner") {
      setDescuentoGlobal({ tipo: "PORCENTAJE", valor: descuentoPct, origen: "CLIENTE" })
      setDescuentoMotivo((motivo) => (motivo.trim() ? motivo : MOTIVO_MAYORISTA))
    } else if (accion === "quitar") {
      setDescuentoGlobal(null)
      setDescuentoMotivo((motivo) => (motivo === MOTIVO_MAYORISTA ? "" : motivo))
    }
  }, [descuentoGlobal, pedidoEnCobro])

  /** Descuento que cambia el cajero: si lo borra, el motivo que puso el cliente se va con él. */
  const cambiarDescuentoGlobal = useCallback((descuento: DescuentoConfig | null) => {
    setDescuentoGlobal(descuento)
    if (!descuento) setDescuentoMotivo((motivo) => (motivo === MOTIVO_MAYORISTA ? "" : motivo))
  }, [])

  const removeItem = useCallback((lineId: string) => {
    setCartItems((prev) => prev.filter((item) => item.lineId !== lineId))
  }, [])

  // Sin líneas ya no se está cobrando el pedido: se suelta con su descuento, para que lo
  // próximo que se cargue no lo dé por cobrado ni herede el cupón.
  if (pedidoEnCobro && cartItems.length === 0) {
    setPedidoEnCobro(null)
    setDescuentoGlobal(null)
    setDescuentoMotivo("")
  }
  if (claveCobro && cartItems.length === 0) setClaveCobro(null)

  const setGarantia = useCallback((lineId: string, dias: number) => {
    setCartItems((prev) =>
      prev.map((item) => (item.lineId === lineId ? { ...item, diasGarantia: dias } : item))
    )
  }, [])

  const setSerieIds = useCallback((lineId: string, serieIds: string[]) => {
    setCartItems((prev) =>
      prev.map((item) => (item.lineId === lineId ? { ...item, serieIds } : item))
    )
  }, [])

  const setItemDescuento = useCallback((lineId: string, d: { tipo: import("./pos-types").TipoDescuento; valor: number }) => {
    setCartItems((prev) =>
      prev.map((item) =>
        item.lineId === lineId
          ? {
              ...item,
              tipoDescuento: d.tipo,
              descuento: d.tipo === "MONTO" ? d.valor : 0,
              porcentajeDescuento: d.tipo === "PORCENTAJE" ? d.valor : 0,
            }
          : item
      )
    )
  }, [])

  // En una línea en divisa el precio editado es el de origen (en su moneda) y se reconvierte.
  const setItemPrecio = useCallback((lineId: string, precio: number) => {
    if (!(precio > 0)) return
    setCartItems((prev) =>
      prev.map((item) => {
        if (item.lineId !== lineId) return item
        if (!item.moneda) return { ...item, precioUnitario: precio }
        if (tcCarrito === null) return item
        return { ...item, precioOrigen: precio, precioUnitario: convertirALocal(precio, tcCarrito, unidadConversion) }
      })
    )
  }, [tcCarrito, unidadConversion])

  const resetVenta = useCallback(() => {
    setCartItems([])
    setCliente({ ...EMPTY_CLIENT })
    setPedidoEnCobro(null)
    setShowClienteSearch(false)
    setDescuentoGlobal(null)
    setDescuentoMotivo("")
  }, [])

  const clearCart = useCallback(async () => {
    if (cartItems.length === 0) return
    const confirmed = await confirm({
      title: "Vaciar carrito",
      description: "¿Querés quitar todos los productos del carrito?",
      confirmText: "Vaciar",
      cancelText: "Cancelar",
      variant: "danger",
    })
    if (confirmed) resetVenta()
  }, [cartItems.length, confirm, resetVenta])

  // F2: antes vaciaba el carrito sin preguntar (el botón "Vaciar" sí
  // preguntaba). Con carrito vacío arranca directo. El ref evita apilar
  // confirmaciones si se aprieta F2 varias veces.
  const confirmandoNuevaVenta = useRef(false)
  const nuevaVenta = useCallback(async () => {
    if (confirmandoNuevaVenta.current) return
    if (cartItemsRef.current.length > 0) {
      confirmandoNuevaVenta.current = true
      const cantidad = cartItemsRef.current.reduce((s, i) => s + i.cantidad, 0)
      try {
        const ok = await confirm({
          title: "Empezar una venta nueva",
          description: `Se van a quitar ${cantidad === 1 ? "el producto" : `los ${cantidad} productos`} del carrito. Si la querés retomar después, apartala con F5.`,
          confirmText: "Vaciar y empezar",
          cancelText: "Seguir con esta",
          variant: "danger",
        })
        if (!ok) return
      } finally {
        confirmandoNuevaVenta.current = false
      }
    }
    resetVenta()
    setMobileTab("products")
    buscador()?.focusSearch()
  }, [confirm, resetVenta, buscador])

  // --- Hold/Recall ---
  // Item 1: holdSale shows a note dialog before parking
  const holdSale = useCallback(async () => {
    if (cartItems.length === 0) return
    setHoldNote("")
    setHoldNoteOpen(true)
  }, [cartItems.length])

  const confirmHoldSale = useCallback((nota: string) => {
    setHoldNoteOpen(false)
    const held: HeldSale = {
      id: `held_${Date.now()}`,
      timestamp: Date.now(),
      cliente: { ...cliente },
      items: [...cartItems],
      nota,
      descuentoGlobal,
      descuentoMotivo,
      pedido: pedidoEnCobro,
      claveCobro,
    }
    const updated = [...heldSales, held]
    setHeldSales(updated)
    saveHeldSales(updated)
    setCartItems([])
    setCliente({ ...EMPTY_CLIENT })
    setPedidoEnCobro(null)
    setShowClienteSearch(false)
    setDescuentoGlobal(null)
    setDescuentoMotivo("")
    setMobileTab("products")
  }, [cartItems, cliente, heldSales, descuentoGlobal, descuentoMotivo, pedidoEnCobro, claveCobro])

  // Una venta apartada guarda los precios y el stock de cuando se apartó. Al
  // recuperarla se avisa qué cambió desde entonces (no se pisa nada: el
  // cajero pudo haber ajustado un precio a mano).
  const avisarCambiosApartada = useCallback(async (
    items: PosCartItem[],
    { titulo, antes } = { titulo: "Cambios desde que se apartó la venta:", antes: "en la venta apartada" }
  ) => {
    const deInventario = items.filter((i) => i.inventarioId)
    if (deInventario.length === 0) return
    try {
      const res = await fetch("/api/inventario/check-stock?scope=venta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: deInventario.map((i) => i.inventarioId), precios: true }),
      })
      if (!res.ok) return
      const { stock = {}, precios = {}, monedas = {} } = await res.json()
      const cambios: string[] = []
      for (const it of deInventario) {
        const id = it.inventarioId!
        const moneda = it.moneda ?? null
        if (id in monedas && (monedas[id] ?? null) !== moneda) {
          const nombreMoneda = (m: string | null) => m ?? "moneda local"
          cambios.push(`${it.nombre}: ahora tiene precio en ${nombreMoneda(monedas[id] ?? null)} (${antes}: ${nombreMoneda(moneda)}). Quitala y volvé a agregarla.`)
        } else if (moneda) {
          if (id in precios && precios[id] !== it.precioOrigen) {
            cambios.push(`${it.nombre}: precio de lista actual ${formatDivisa(precios[id], moneda)} (${antes}: ${formatDivisa(it.precioOrigen ?? 0, moneda)})`)
          }
        } else if (id in precios && precios[id] !== it.precioUnitario) {
          cambios.push(`${it.nombre}: precio de lista actual ${formatPrice(precios[id])} (${antes}: ${formatPrice(it.precioUnitario)})`)
        }
        if (id in stock && stock[id] < it.cantidad) {
          cambios.push(`${it.nombre}: hay ${stock[id]} en stock y la venta tiene ${it.cantidad}`)
        }
      }
      if (cambios.length > 0) {
        await showError(`${titulo}\n${cambios.join("\n")}`)
      }
    } catch {
      // Sin red el aviso no es crítico: la venta igual se valida al cobrar
    }
  }, [formatPrice, showError])

  const recallSale = useCallback(
    (id: string) => {
      const sale = heldSales.find((s) => s.id === id)
      if (!sale) return
      // Sin la config de moneda (cargando o con error) o con la cotización en camino no se puede
      // decidir si sus líneas en divisa se venden: la apartada queda guardada en vez de perder
      // esas líneas.
      if ((!configMoneda || tipoCambioCargando) && sale.items.some((i) => i.moneda)) {
        void showError(MONEDA_CARGANDO)
        return
      }

      if (cartItems.length > 0) {
        const currentHeld: HeldSale = {
          id: `held_${Date.now()}`,
          timestamp: Date.now(),
          cliente: { ...cliente },
          items: [...cartItems],
          nota: "",
          descuentoGlobal,
          descuentoMotivo,
          pedido: pedidoEnCobro,
          claveCobro,
        }
        const withCurrent = [...heldSales, currentHeld]
        const withoutRecalled = withCurrent.filter((s) => s.id !== id)
        setHeldSales(withoutRecalled)
        saveHeldSales(withoutRecalled)
      } else {
        const updated = heldSales.filter((s) => s.id !== id)
        setHeldSales(updated)
        saveHeldSales(updated)
      }

      // Clear stale serieIds on serialized items so cashier picks fresh available series.
      // Con un cobro sin respuesta se dejan: son parte de lo que identifica esa venta.
      const sinSeries = sale.items.map((item) =>
        item.trackeaSeries && !sale.claveCobro ? { ...item, serieIds: [] } : item
      )
      // Las líneas en divisa se reconvierten con la cotización en uso; las que ya no se pueden
      // vender se quitan y se avisa por cada una.
      const { items: restoredItems, avisos } = reconvertirApartada(
        sinSeries, configMoneda, tipoCambio, tcCarrito ?? tcHook, unidadConversion
      )
      setCartItems(restoredItems)
      setCliente(sale.cliente)
      setPedidoEnCobro(sale.pedido ?? null)
      setClaveCobro(sale.claveCobro ?? null)
      setDescuentoGlobal(sale.descuentoGlobal ?? null)
      setDescuentoMotivo(sale.descuentoMotivo ?? "")
      setMobileTab("cart")
      void (async () => {
        if (avisos.length > 0) await showError(avisos.join("\n"))
        await avisarCambiosApartada(restoredItems)
      })()
    },
    [heldSales, cartItems, cliente, descuentoGlobal, descuentoMotivo, pedidoEnCobro, claveCobro, avisarCambiosApartada, configMoneda, tipoCambio, tipoCambioCargando, tcCarrito, tcHook, unidadConversion, showError]
  )



  // --- Carrito guardado: sobrevive a Salir, Abrir caja y recargar ---
  const restaurando = useRef(false)
  useEffect(() => {
    if (carritoListo || restaurando.current || estadoSesion === "loading") return
    const guardado = claveGuardado ? leerCarrito(claveGuardado) : null
    if (!claveGuardado || !guardado) {
      setCarritoListo(true)
      return
    }
    // Las líneas en divisa se reconvierten a la cotización del momento.
    if (guardado.items.some((i) => i.moneda) && monedaCargando) return
    restaurando.current = true
    void (async () => {
      const { claveCobro: cobro, cliente: clienteGuardado } = guardado
      // Se recargó con un cobro en vuelo: puede haber entrado aunque acá no llegó la respuesta.
      const registrada = cobro ? await ventaRegistradaCon(cobro.clave).catch(() => null) : null
      const esLaMisma =
        cobro !== null &&
        cobro.firma ===
          firmaVenta({
            items: guardado.items,
            cliente: { ...clienteGuardado, telefono: "" },
            descuentoGlobal: guardado.descuentoGlobal,
            cotizacionId: guardado.pedido?.id ?? null,
          })
      if (registrada && esLaMisma) {
        borrarCarrito(claveGuardado)
        setSuccessData(registrada)
        setLastSaleData(registrada)
        setCarritoListo(true)
        return
      }

      const { items, avisos } = configMoneda
        ? reconvertirApartada(guardado.items, configMoneda, tipoCambio, tcCarrito ?? tcHook, unidadConversion)
        : { items: guardado.items, avisos: [] }
      setCartItems((actuales) => [...items, ...actuales])
      setCliente({ ...clienteGuardado, telefono: "" })
      setPedidoEnCobro(guardado.pedido)
      setDescuentoGlobal(guardado.descuentoGlobal)
      setDescuentoMotivo(guardado.descuentoMotivo)
      setClaveCobro(registrada ? null : cobro)
      setCarritoListo(true)

      if (clienteGuardado.id && guardado.teniaTelefono) {
        fetch(`/api/clientes/${clienteGuardado.id}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((c) => {
            if (!c?.telefono) return
            setCliente((actual) => (actual.id === clienteGuardado.id ? { ...actual, telefono: c.telefono } : actual))
          })
          .catch(() => {})
      }
      toast.info("Recuperamos la venta que tenías sin cobrar", {
        description:
          !clienteGuardado.id && guardado.teniaTelefono
            ? "El teléfono del cliente no se guarda: cargalo de nuevo si lo necesitás."
            : undefined,
      })
      if (registrada) {
        await showError(
          `La venta #${registrada.numeroVenta} ya había quedado registrada con parte de estos productos. Revisala en Ventas antes de cobrar esta.`
        )
      }
      if (avisos.length > 0) await showError(avisos.join("\n"))
      await avisarCambiosApartada(items, { titulo: "Cambios desde que dejaste esta venta:", antes: "en el carrito" })
    })()
  }, [
    carritoListo, estadoSesion, claveGuardado, monedaCargando, configMoneda, tipoCambio, tcCarrito, tcHook,
    unidadConversion, avisarCambiosApartada, showError,
  ])

  useEffect(() => {
    if (!carritoListo || !claveGuardado) return
    if (cartItems.length === 0) {
      borrarCarrito(claveGuardado)
      return
    }
    carritoAsalvo.current = guardarCarrito(claveGuardado, {
      items: cartItems,
      cliente: { id: cliente.id, nombre: cliente.nombre },
      teniaTelefono: !!cliente.telefono,
      descuentoGlobal,
      descuentoMotivo,
      pedido: pedidoEnCobro,
      claveCobro,
    })
  }, [carritoListo, claveGuardado, cartItems, cliente, descuentoGlobal, descuentoMotivo, pedidoEnCobro, claveCobro])

  // Solo si no se pudo guardar hay algo que perder: ahí se pregunta antes de salir.
  const hayAlgoQuePerder = () => cartItemsRef.current.length > 0 && !carritoAsalvo.current
  useEffect(() => {
    const alSalir = (e: BeforeUnloadEvent) => {
      if (cartItemsRef.current.length > 0 && !carritoAsalvo.current) e.preventDefault()
    }
    window.addEventListener("beforeunload", alSalir)
    return () => window.removeEventListener("beforeunload", alSalir)
  }, [])
  const irA = async (destino: string) => {
    if (hayAlgoQuePerder()) {
      const ok = await confirm({
        title: "Salir del punto de venta",
        description: "Hay productos en el carrito y no los pudimos guardar en este navegador. Si salís, se pierden.",
        confirmText: "Salir igual",
        cancelText: "Seguir con la venta",
        variant: "danger",
      })
      if (!ok) return
    }
    router.push(destino)
  }

  // /pos?pedido=<id>: arma el carrito con un pedido del catálogo. Espera a que
  // carguen la moneda (las líneas en divisa se convierten) y la configuración
  // (garantía por defecto de la org), y corre una sola vez.
  const pedidoCargado = useRef(false)
  useEffect(() => {
    if (pedidoCargado.current || !carritoListo || monedaCargando || configEstado === "cargando") return
    const pedidoId = new URLSearchParams(window.location.search).get("pedido")
    if (!pedidoId) return
    pedidoCargado.current = true
    // Sacar el parámetro: recargar la página no tiene que volver a cargar el pedido.
    const url = new URL(window.location.href)
    url.searchParams.delete("pedido")
    window.history.replaceState(null, "", url.pathname + url.search)
    // Ese pedido ya estaba en el carrito que se recuperó.
    if (pedidoEnCobro?.id === pedidoId) return
    if (cartItemsRef.current.length > 0) {
      confirmHoldSale("")
      toast.info("Apartamos la venta que tenías sin cobrar", {
        description: "La recuperás con F6 o con el botón Recuperar.",
      })
    }
    void (async () => {
      try {
        const res = await fetch(`/api/catalogo/pedidos/${encodeURIComponent(pedidoId)}/carrito`)
        const data = await res.json().catch(() => null)
        if (!res.ok || !data) {
          await showError(data?.error || "No se pudo cargar el pedido")
          return
        }
        if (cartItemsRef.current.length > 0) {
          await showError("El carrito ya tiene productos. Vaciálo y volvé a tocar Cobrar en el pedido.")
          return
        }
        const { items, avisos } = lineasPedidoACarrito(
          data.lineas as LineaPedido[],
          monedaRef.current,
          orgGarantiaDefault,
        )
        setCartItems(items)
        setCliente(
          data.cliente
            ? { id: data.cliente.id, nombre: data.cliente.nombre, telefono: data.cliente.telefono ?? "" }
            : { ...EMPTY_CLIENT }
        )
        setPedidoEnCobro({ id: data.pedido.id, numero: data.pedido.numero, clienteNombre: data.cliente?.nombre ?? null })
        const descuentoPedido = (data.descuentoGlobal as DescuentoConfig | null) ?? null
        setDescuentoGlobal(descuentoPedido)
        setDescuentoMotivo(descuentoPedido && data.cuponCodigo ? `Cupón ${data.cuponCodigo}` : "")
        setMobileTab("cart")
        if (avisos.length > 0) await showError(avisos.join("\n"))
      } catch {
        await showError("No se pudo cargar el pedido")
      }
    })()
  }, [carritoListo, monedaCargando, configEstado, orgGarantiaDefault, pedidoEnCobro?.id, confirmHoldSale, showError])

  const deleteHeldSale = useCallback(
    (id: string) => {
      const updated = heldSales.filter((s) => s.id !== id)
      setHeldSales(updated)
      saveHeldSales(updated)
    },
    [heldSales]
  )

  // --- Print ticket ---
  const printTicket = useCallback(async (ventaData: any) => {
    if (!printer.connected) return false
    setPrinting(true)
    try {
      const ticketData = {
        numeroVenta: ventaData.numeroVenta,
        // La fecha de la venta: al reimprimir salía la de hoy
        fecha: new Date(ventaData.createdAt ?? Date.now()).toLocaleString("es-AR", { timeZone: timezone }),
        cliente: {
          nombre: ventaData.clienteNombre || "Consumidor Final",
          telefono: ventaData.clienteTelefono,
        },
        vendedor: ventaData.vendedor?.nombre || "",
        items: (ventaData.items || []).map((item: any) => ({
          descripcion: item.descripcion,
          cantidad: item.cantidad,
          precioUnitario: item.precioUnitario,
          subtotal: item.cantidad * item.precioUnitario,
          diasGarantia: item.diasGarantia || 0,
        })),
        subtotal: ventaData.subtotal || ventaData.total,
        descuento: ventaData.descuento || 0,
        total: ventaData.total,
        metodoPago: ventaData.metodoPago,
        nombreEmpresa: ventaData.organizationName,
        ivaRegimen: ventaData.ivaRegimen ?? null,
        ivaTasa: ventaData.ivaTasa ?? null,
        ivaMonto: ventaData.ivaMonto ?? null,
        ivaPorTasa: ventaData.ivaPorTasa ?? null,
        redondeoMonto: ventaData.redondeoMonto ?? null,
        pagos: (ventaData.pagos || []).map((p: any) => ({ metodoPago: p.metodoPago, monto: Number(p.monto) || 0 })),
        saldoPendiente: ventaData.saldoPendiente ?? null,
      }
      const commands = generateTicketCommands(ticketData, printerWidth)
      // print() no tira: devuelve false si la impresora falló. Antes se
      // respondía true igual y el cajero no se enteraba de que no salió.
      return await printer.print(commands)
    } catch (err) {
      console.error("Print error:", err)
      return false
    } finally {
      setPrinting(false)
    }
  }, [printer, timezone, printerWidth])

  // --- Print ticket via browser print dialog (fallback when no USB printer) ---
  const printTicketHTML = useCallback((ventaData: any) => {
    const html = buildTicketHTML(ventaData, { timezone, printerWidth, formatPrice })

    const printWindow = window.open("", "_blank", "width=320,height=600")
    if (!printWindow) {
      void showError("El navegador bloqueó la ventana para imprimir. Permití las ventanas emergentes de este sitio y probá de nuevo.")
    } else {
      printWindow.document.write(html)
      printWindow.document.close()

      const doc = printWindow.document
      const triggerPrint = async () => {
        try { await doc.fonts.ready } catch { /* fall back to current metrics */ }
        ajustarPaginaImpresion(doc, doc.body, printerWidth)
        printWindow.focus()
        printWindow.print()
      }
      if (doc.readyState === "complete") {
        void triggerPrint()
      } else {
        printWindow.onload = () => { void triggerPrint() }
      }
    }
  }, [timezone, printerWidth, formatPrice, showError])

  // --- Checkout ---
  const handleCheckoutComplete = useCallback(async (ventaData: any, cobro?: CobroMostrador) => {
    setCheckoutOpen(false)
    setSuccessData(ventaData)
    setSuccessCobro(cobro ?? null)
    // Item 3: persist last sale for reprint after overlay closes
    setLastSaleData(ventaData)
    setCartItems([])
    setCliente({ ...EMPTY_CLIENT })
    setPedidoEnCobro(null)
    setShowClienteSearch(false)
    setDescuentoGlobal(null)
    setDescuentoMotivo("")
    // Facturación electrónica: nueva venta, limpiar estado de emisión anterior
    setEmitiendoFE(false)
    setComprobanteFE(null)
    setErrorFE(null)

    // Auto-print ticket if printer connected. Si falla lo dice la pantalla de venta registrada.
    setTicketImpreso(null)
    if (printer.connected) setTicketImpreso(await printTicket(ventaData))
  }, [printer.connected, printTicket])

  const handleSuccessClose = useCallback(() => {
    setSuccessData(null)
    setSuccessCobro(null)
    setMobileTab("products")
    // Facturación electrónica: limpiar estado de emisión al cerrar el overlay
    setEmitiendoFE(false)
    setComprobanteFE(null)
    setErrorFE(null)
    buscador()?.focusSearch()
  }, [buscador])

  // Facturación electrónica: emitir comprobante para la venta del overlay actual
  const handleEmitirFactura = useCallback(async () => {
    if (!successData?.id || emitiendoFE || comprobanteFE) return
    setEmitiendoFE(true)
    setErrorFE(null)
    const resultado = await emitirComprobanteArca(successData.id)
    if (resultado.kind === "error" || (resultado.kind === "yaEmitido" && !resultado.comprobante && resultado.message)) {
      setErrorFE(resultado.message ?? null)
    } else {
      setComprobanteFE(resultado.comprobante)
    }
    setEmitiendoFE(false)
  }, [successData, emitiendoFE, comprobanteFE])

  // Item 2: build WhatsApp URL for manual phone share
  const buildManualWhatsAppUrl = useCallback((phone: string, ventaData: any) => {
    const ctx = buildVentaContext(ventaData as VentaForTemplate, formatPrice)
    const msg = renderVentaMessageCorto(plantillaCorta, ctx)
    return generateWhatsAppUrl(phone, msg, pais)
  }, [formatPrice, plantillaCorta, pais])

  // --- Barcode scanner ---
  // Lector y cámara agregan igual que el buscador: con series y garantía del
  // producto (antes un serializado escaneado entraba como si no lo fuera) y
  // avisando cuando ya no hay más stock (antes se ignoraba la unidad y se
  // mostraba "agregado" igual).
  // Los errores de escaneo son toasts, no modales: el cajero sigue escaneando
  // sin tener que cerrar nada y el foco queda donde estaba (el lector escribe
  // sobre la página, no sobre un diálogo). Antes cada código desconocido
  // abría un modal y un error de red no mostraba nada.
  const avisarEscaneo = useCallback(
    (mensaje: string, opciones?: { descripcion?: string; ventaManual?: boolean }) => {
      try {
        navigator.vibrate?.(200)
      } catch {
        // vibrate no existe o está bloqueado: el toast alcanza
      }
      toast.error(mensaje, {
        id: "pos-escaneo",
        description: opciones?.descripcion,
        ...(opciones?.ventaManual && {
          action: {
            label: "Venta manual",
            onClick: () => {
              setMobileTab("products")
              buscador()?.openManual()
            },
          },
        }),
      })
    },
    [buscador]
  )

  const agregarEscaneado = useCallback(
    (item: any) => {
      if ((item.stock ?? 0) <= 0) {
        avisarEscaneo(`"${item.nombre}" no tiene stock`, {
          descripcion: "Revisá el stock en Inventario antes de venderlo.",
        })
        return
      }
      const enCarrito = cartItemsRef.current
        .filter((i) => i.inventarioId === item.id)
        .reduce((s, i) => s + i.cantidad, 0)
      if (enCarrito >= item.stock) {
        avisarEscaneo(`No hay más stock de "${item.nombre}"`, {
          descripcion: `Ya hay ${enCarrito} en el carrito.`,
        })
        return
      }
      const agregado = addProduct({
        id: item.id,
        codigo: item.codigo,
        nombre: item.nombre,
        stock: item.stock,
        precioVenta: item.precioVenta,
        trackeaSeries: item.trackeaSeries ?? false,
        diasGarantiaDefault: item.diasGarantiaDefault ?? null,
        moneda: item.moneda ?? null,
        ivaTasa: item.ivaTasa ?? null,
      })
      if (!agregado) return
      // Item 5: Show brief scan success indicator (~1.2s)
      if (scanSuccessTimerRef.current) clearTimeout(scanSuccessTimerRef.current)
      setScanSuccess({ nombre: item.nombre })
      scanSuccessTimerRef.current = setTimeout(() => setScanSuccess(null), 1200)
    },
    [addProduct, avisarEscaneo]
  )

  const avisarCodigoDesconocido = useCallback(
    (code: string) =>
      avisarEscaneo(`El código ${code} no está en el inventario`, {
        descripcion: "Podés venderlo igual como producto manual.",
        ventaManual: true,
      }),
    [avisarEscaneo]
  )

  // Las lecturas se resuelven de a una y en orden: la segunda ya ve en el carrito lo que
  // sumó la primera (tope de stock) y ninguna se pierde por llegar antes de tiempo.
  const filaDeLecturas = useRef<Promise<unknown>>(Promise.resolve())
  const resolverLectura = useCallback(
    (texto: string, { buscarPorTexto }: { buscarPorTexto: boolean }): Promise<ResultadoLectura> => {
      const resolver = async (): Promise<ResultadoLectura> => {
        if (!montado.current) return "error"
        // Un pedido colgado no puede frenar a las lecturas que esperan detrás.
        const corte = new AbortController()
        const reloj = setTimeout(() => corte.abort(), ESPERA_MAXIMA_LECTURA_MS)
        const pedir = async (url: string) => {
          const res = await fetch(url, { signal: corte.signal })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return res.json()
        }
        try {
          const data = await pedir(`/api/inventario/barcode?code=${encodeURIComponent(texto)}&scope=venta`)
          if (!montado.current) return "error"
          if (data.found && data.item) {
            agregarEscaneado(data.item)
            return "resuelta"
          }
          if (buscarPorTexto) {
            const filas = await pedir(`/api/inventario/search?q=${encodeURIComponent(texto)}&limit=20&scope=venta`)
            if (!montado.current) return "error"
            if (Array.isArray(filas) && filas.length === 1) {
              agregarEscaneado(filas[0])
              return "resuelta"
            }
            if (Array.isArray(filas) && filas.length > 1) return "varios"
          }
          avisarCodigoDesconocido(texto)
          return "desconocida"
        } catch {
          if (!montado.current) return "error"
          avisarEscaneo(`No se pudo buscar el código ${texto}`, {
            descripcion: "Revisá la conexión y volvé a escanearlo. Si sigue fallando, buscalo a mano.",
          })
          return "error"
        } finally {
          clearTimeout(reloj)
        }
      }
      const turno = filaDeLecturas.current.then(resolver)
      filaDeLecturas.current = turno
      return turno
    },
    [agregarEscaneado, avisarEscaneo, avisarCodigoDesconocido]
  )

  const handleBarcodeScan = useCallback(
    (barcode: string) => {
      const code = barcode.trim()
      if (code) void resolverLectura(code, { buscarPorTexto: false })
    },
    [resolverLectura]
  )
  const handleEnterEnBuscador = useCallback(
    (texto: string) => resolverLectura(texto, { buscarPorTexto: true }),
    [resolverLectura]
  )

  useBarcodeScanner({
    onScan: handleBarcodeScan,
    enabled: !checkoutOpen && !heldSalesOpen && !successData && !scannerOpen && !devolucionOpen && !devolucionVenta && !holdNoteOpen,
  })

  // --- Keyboard shortcuts ---
  usePosShortcuts({
    onNewSale: () => void nuevaVenta(),
    onSearchFocus: () => {
      setMobileTab("products")
      buscador()?.focusSearch()
    },
    onHoldSale: holdSale,
    onRecallSale: () => setHeldSalesOpen(true),
    onCheckout: abrirCobro,
    onToggleClient: () => {
      setMobileTab("cart")
      setShowClienteSearch((prev) => !prev)
    },
    enabled: !checkoutOpen && !heldSalesOpen && !successData && !scannerOpen && !devolucionOpen && !devolucionVenta && !holdNoteOpen,
  })

  const chipCotizacion =
    configMoneda?.habilitada ? (
      <ChipCotizacion
        tipoCambio={tipoCambio}
        monedaLocal={configMoneda.monedaLocal}
        monedaExtranjera={configMoneda.monedaExtranjera}
      />
    ) : null

  return (
    <div className="fixed inset-0 z-50 bg-background flex flex-col">
      {/* ===== Top bar ===== */}
      <header className="h-12 border-b bg-background flex items-center justify-between px-3 shrink-0">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5"
            // Al panel, no a Ventas: el POS tapa toda la pantalla (incluido el menú),
            // así que este botón es la única salida, y desde el panel se llega a todo.
            onClick={() => void irA("/dashboard")}
            aria-label="Salir"
            title="Volver al panel"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Salir</span>
          </Button>
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-primary" />
            <h1 className="font-semibold text-sm sm:text-base">Punto de venta</h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Printer status/connect button */}
          {printer.isSupported && (
            <Button
              variant={printer.connected ? "ghost" : "outline"}
              size="sm"
              className={cn(
                "h-8 gap-1.5 text-xs",
                printer.connected && "text-success-text",
                printer.error && "text-destructive-text"
              )}
              onClick={printer.connected ? printer.disconnect : printer.connect}
              title={
                printer.connected
                  ? `Conectada: ${printer.device?.name} (click para desconectar)`
                  : "Conectar impresora térmica"
              }
              aria-label={printerLabel}
              loading={printer.connecting}
            >
              {printer.connected ? (
                <Printer className="h-3.5 w-3.5" />
              ) : (
                <Unplug className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">{printerLabel}</span>
            </Button>
          )}

          {/* Printer width toggle (phones: in the ⋯ menu) */}
          <div className="max-sm:hidden flex items-center rounded-md border overflow-hidden h-8">
            <button
              type="button"
              onClick={() => handleSetPrinterWidth(58)}
              className={cn(
                "px-2 h-full text-xs font-medium transition-colors",
                printerWidth === 58
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:bg-muted"
              )}
              title="Impresora térmica 58mm"
            >
              58mm
            </button>
            <button
              type="button"
              onClick={() => handleSetPrinterWidth(80)}
              className={cn(
                "px-2 h-full text-xs font-medium transition-colors",
                printerWidth === 80
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:bg-muted"
              )}
              title="Impresora térmica 80mm"
            >
              80mm
            </button>
          </div>

          {/* Item 3: Reprint last ticket button — only shown when a sale was made */}
          {lastSaleData && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs max-sm:hidden"
              onClick={async () => {
                if (printer.connected) {
                  const impreso = await printTicket(lastSaleData)
                  if (!impreso) await showError("No se pudo imprimir el ticket. Revisá la impresora.")
                } else {
                  printTicketHTML(lastSaleData)
                }
              }}
              disabled={printing}
              title={`Reimprimir venta #${lastSaleData.numeroVenta}`}
              aria-label="Reimprimir"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Reimprimir</span>
            </Button>
          )}

          {/* Devolucion button (solo ADMIN: la API rechaza a los demás) */}
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs max-sm:hidden"
              onClick={() => setDevolucionOpen(true)}
              title="Procesar devolución"
              aria-label="Devolución"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Devolución</span>
            </Button>
          )}

          {/* Phones: ticket width, reprint and returns share one overflow menu */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0 sm:hidden" aria-label="Más opciones">
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <div className="px-2 py-1.5 text-xs text-muted-foreground">Ancho del ticket</div>
              {([58, 80] as const).map((w) => (
                <DropdownMenuItem key={w} onClick={() => handleSetPrinterWidth(w)}>
                  <Check className={cn("mr-2 h-4 w-4", printerWidth !== w && "invisible")} />
                  {w} mm
                </DropdownMenuItem>
              ))}
              {(lastSaleData || isAdmin) && <DropdownMenuSeparator />}
              {lastSaleData && (
                <DropdownMenuItem
                  disabled={printing}
                  onClick={async () => {
                    if (printer.connected) {
                      const impreso = await printTicket(lastSaleData)
                      if (!impreso) await showError("No se pudo imprimir el ticket. Revisá la impresora.")
                    } else {
                      printTicketHTML(lastSaleData)
                    }
                  }}
                >
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Reimprimir #{lastSaleData.numeroVenta}
                </DropdownMenuItem>
              )}
              {isAdmin && (
                <DropdownMenuItem onClick={() => setDevolucionOpen(true)}>
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Devolución
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Shortcuts toggle - desktop only */}
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 text-xs hidden lg:flex"
            onClick={() => setShowShortcuts(!showShortcuts)}
          >
            <Keyboard className="h-3.5 w-3.5" />
            Atajos
          </Button>
        </div>
      </header>

      {/* Shortcuts bar - desktop only */}
      {showShortcuts && (
        <div className="hidden lg:flex bg-muted border-b px-3 py-2 flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground shrink-0">
          <span><kbd className="px-1.5 py-0.5 rounded bg-background border text-xs font-mono">F2</kbd> Nueva venta</span>
          <span><kbd className="px-1.5 py-0.5 rounded bg-background border text-xs font-mono">F4</kbd> Buscar producto</span>
          <span><kbd className="px-1.5 py-0.5 rounded bg-background border text-xs font-mono">F5</kbd> Apartar venta</span>
          <span><kbd className="px-1.5 py-0.5 rounded bg-background border text-xs font-mono">F6</kbd> Recuperar venta</span>
          <span><kbd className="px-1.5 py-0.5 rounded bg-background border text-xs font-mono">F7</kbd> Cliente</span>
          <span><kbd className="px-1.5 py-0.5 rounded bg-background border text-xs font-mono">F8</kbd> Cobrar</span>
          <span><kbd className="px-1.5 py-0.5 rounded bg-background border text-xs font-mono">Scanner</kbd> Código de barras</span>
        </div>
      )}

      {/* Caja cerrada: las ventas no entran en ningún arqueo */}
      {cajaAbierta === false && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-warning/30 bg-warning-50 px-3 py-2 text-sm font-medium text-warning-text dark:bg-warning/10">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Caja cerrada
              <span className="max-sm:hidden">
                {exigeCajaAbierta
                  ? " — abrila para poder vender"
                  : " — las ventas no quedan registradas en el arqueo"}
              </span>
              .
            </span>
          </span>
          <Button
            asChild
            size="sm"
            variant="outline"
            className="h-8 shrink-0 border-warning/40 text-warning-text hover:bg-warning-100 dark:hover:bg-warning/15"
          >
            <Link
              href="/caja"
              onClick={(e) => {
                if (!hayAlgoQuePerder()) return
                e.preventDefault()
                void irA("/caja")
              }}
            >
              Abrir caja
            </Link>
          </Button>
        </div>
      )}

      {pedidoEnCobro && (
        <div className="flex items-center gap-2 border-b bg-primary/5 px-4 py-2 text-sm" data-testid="pos-pedido-en-cobro">
          <ShoppingBag className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1 truncate">
            Cobrando el pedido <strong>{pedidoEnCobro.numero}</strong> del catálogo
            {pedidoEnCobro.clienteNombre ? ` de ${pedidoEnCobro.clienteNombre}` : ""}. Al cobrar se suelta su reserva y queda como cobrado.
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 shrink-0 gap-1"
            onClick={() => setPedidoEnCobro(null)}
            title="El carrito sigue como una venta común y el pedido queda pendiente"
          >
            <X className="h-3.5 w-3.5" />
            Desvincular
          </Button>
        </div>
      )}

      {/* ===== Desktop: Split view ===== */}
      <div className="hidden lg:flex flex-1 overflow-hidden">
        {/* Left: Product search */}
        <div className="w-[60%] border-r overflow-hidden flex flex-col">
          <PosProductSearch ref={searchDesktopRef} onAddProduct={addProduct} onEnter={handleEnterEnBuscador} onAddManualProduct={addManualProduct} onOpenScanner={() => setScannerOpen(true)} scanSuccess={scanSuccess} onVentaSucursal={handleVentaSucursal} agruparVariantes={agruparVariantes} noVendible={noVendible} />
        </div>
        {/* Right: Cart */}
        <div className="w-[40%] overflow-hidden flex flex-col">
          <PosCart
            items={cartItems}
            cliente={cliente}
            onUpdateQuantity={updateQuantity}
            onRemoveItem={removeItem}
            onSetGarantia={setGarantia}
            onSetSerieIds={setSerieIds}
            onSetCliente={elegirCliente}
            onCheckout={abrirCobro}
            checkoutDisabledReason={checkoutBloqueo}
            onHoldSale={holdSale}
            onRecallSale={() => setHeldSalesOpen(true)}
            onClearCart={clearCart}
            heldCount={heldSales.length}
            showClienteSearch={showClienteSearch}
            onToggleClienteSearch={() => setShowClienteSearch((prev) => !prev)}
            descuentoGlobal={descuentoGlobal}
            descuentoMotivo={descuentoMotivo}
            onSetItemDescuento={setItemDescuento}
            onSetDescuentoGlobal={cambiarDescuentoGlobal}
            onSetDescuentoMotivo={setDescuentoMotivo}
            onSetPrecio={setItemPrecio}
            chipCotizacion={chipCotizacion}
            fiscal={fiscal}
            ventaSucursalNombre={ventaSucursal?.nombre ?? null}
            ventaAlcanceOrg={ventaSucursal?.alcanceOrg ?? false}
          />
        </div>
      </div>

      {/* ===== Mobile: Tab-based view ===== */}
      <div className="flex-1 flex flex-col lg:hidden overflow-hidden">
        {/* Content area — keep both mounted to preserve search state + scroll */}
        <div className="flex-1 overflow-hidden relative">
          <div
            style={{ display: mobileTab === "products" ? "block" : "none" }}
            className="absolute inset-0 overflow-hidden"
          >
            <PosProductSearch ref={searchMobileRef} onAddProduct={addProduct} onEnter={handleEnterEnBuscador} onAddManualProduct={addManualProduct} onOpenScanner={() => setScannerOpen(true)} scanSuccess={scanSuccess} onVentaSucursal={handleVentaSucursal} agruparVariantes={agruparVariantes} noVendible={noVendible} />
          </div>
          <div
            style={{ display: mobileTab === "cart" ? "block" : "none" }}
            className="absolute inset-0 overflow-hidden"
          >
            <PosCart
              items={cartItems}
              cliente={cliente}
              onUpdateQuantity={updateQuantity}
              onRemoveItem={removeItem}
              onSetGarantia={setGarantia}
              onSetSerieIds={setSerieIds}
              onSetCliente={elegirCliente}
              onCheckout={abrirCobro}
            checkoutDisabledReason={checkoutBloqueo}
              onHoldSale={holdSale}
              onRecallSale={() => setHeldSalesOpen(true)}
              onClearCart={clearCart}
              heldCount={heldSales.length}
              showClienteSearch={showClienteSearch}
              onToggleClienteSearch={() => setShowClienteSearch((prev) => !prev)}
              descuentoGlobal={descuentoGlobal}
              descuentoMotivo={descuentoMotivo}
              onSetItemDescuento={setItemDescuento}
              onSetDescuentoGlobal={cambiarDescuentoGlobal}
              onSetDescuentoMotivo={setDescuentoMotivo}
              onSetPrecio={setItemPrecio}
              chipCotizacion={chipCotizacion}
              fiscal={fiscal}
              ventaSucursalNombre={ventaSucursal?.nombre ?? null}
              ventaAlcanceOrg={ventaSucursal?.alcanceOrg ?? false}
            />
          </div>
        </div>

        {/* Mobile bottom tab bar */}
        <div className="shrink-0 border-t bg-background safe-area-bottom">
          <div className="grid grid-cols-2 h-14">
            <button
              type="button"
              onClick={() => setMobileTab("products")}
              className={cn(
                "flex flex-col items-center justify-center gap-0.5 transition-colors",
                mobileTab === "products" ? "text-primary" : "text-muted-foreground"
              )}
            >
              {/* Same active pill as the app's bottom nav */}
              <span className={cn("flex h-7 w-14 items-center justify-center rounded-full transition-colors", mobileTab === "products" && "bg-primary/10")}>
                <Package className="h-5 w-5" />
              </span>
              <span className={cn("text-xs font-medium", mobileTab === "products" && "font-semibold")}>Productos</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("cart")}
              className={cn(
                "relative flex flex-col items-center justify-center gap-0.5 transition-colors",
                mobileTab === "cart" ? "text-primary" : "text-muted-foreground"
              )}
            >
              <div className={cn("relative flex h-7 w-14 items-center justify-center rounded-full transition-colors", mobileTab === "cart" && "bg-primary/10")}>
                <ShoppingCart className="h-5 w-5" />
                {cartCount > 0 && (
                  <span className="absolute -top-1 right-1.5 min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-primary text-primary-foreground text-xs leading-none font-bold px-1">
                    {cartCount}
                  </span>
                )}
              </div>
              <span className="max-w-full truncate px-1 text-xs font-medium">
                {cartTotal > 0 ? formatPrice(cartTotal) : "Carrito"}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* ===== Mobile: Floating cart badge (on products tab) ===== */}
      {mobileTab === "products" && cartCount > 0 && (
        <div className="lg:hidden fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] left-4 right-4 z-[51]">
          <button
            type="button"
            onClick={() => setMobileTab("cart")}
            className="w-full flex items-center justify-between bg-primary text-primary-foreground rounded-xl px-4 py-3 shadow-lg active:scale-[0.98] transition-transform"
          >
            <div className="flex items-center gap-3">
              <div className="relative">
                <ShoppingCart className="h-5 w-5" />
                <span className="absolute -top-1 -right-1.5 min-w-[16px] h-[16px] flex items-center justify-center rounded-full bg-primary-foreground text-primary text-xs leading-none font-bold px-0.5">
                  {cartCount}
                </span>
              </div>
              <span className="text-sm font-medium">Ver carrito</span>
            </div>
            <span className="text-lg font-bold">{formatPrice(cartTotal)}</span>
          </button>
        </div>
      )}

      {/* ===== Dialogs ===== */}
      <PosCheckoutDialog
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        items={cartItems}
        cliente={cliente}
        onComplete={handleCheckoutComplete}
        descuentoGlobal={descuentoGlobal}
        descuentoMotivo={descuentoMotivo.trim() || undefined}
        fiscal={fiscal}
        tipoCambio={tcCarrito}
        onCotizacionCambiada={onCotizacionCambiada}
        cotizacionId={pedidoEnCobro?.id ?? null}
        claveCobro={claveCobro}
        onClaveCobro={setClaveCobro}
        onSetCliente={elegirCliente}
      />

      <PosHeldSales
        open={heldSalesOpen}
        onClose={() => setHeldSalesOpen(false)}
        heldSales={heldSales}
        onRecall={recallSale}
        onDelete={deleteHeldSale}
      />

      <PosDevolucionSearch
        open={devolucionOpen}
        onClose={() => setDevolucionOpen(false)}
        onVentaFound={(v) => {
          setDevolucionOpen(false)
          setDevolucionVenta(v)
        }}
      />

      {devolucionVenta && (
        <DevolucionForm
          open
          onOpenChange={(o) => {
            if (!o) setDevolucionVenta(null)
          }}
          venta={devolucionVenta}
          onSuccess={() => setDevolucionVenta(null)}
        />
      )}

      <BarcodeScanner
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        scopeVenta
        onResult={(result) => {
          // Scanner ya consultó la API; reusar resultado en vez de re-fetchear.
          if (result.found && result.item) {
            agregarEscaneado(result.item)
          } else {
            avisarCodigoDesconocido(result.code)
          }
        }}
      />

      {/* ===== Item 1: Hold-sale note dialog ===== */}
      <ResponsiveDialog open={holdNoteOpen} onOpenChange={setHoldNoteOpen}>
        <ResponsiveDialogContent
          className="sm:max-w-sm"
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            holdNoteRef.current?.focus()
          }}
        >
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Apartar venta</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              Queda guardada para cobrarla después. La recuperás con F6 o con el botón Recuperar.
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="pos-nota-apartar">Nota (opcional)</Label>
            <Input
              id="pos-nota-apartar"
              ref={holdNoteRef}
              value={holdNote}
              onChange={(e) => setHoldNote(e.target.value)}
              placeholder="Ej: Cliente vuelve en 20 min..."
              className="h-11"
              onKeyDown={(e) => {
                if (e.key === "Enter") confirmHoldSale(holdNote)
              }}
            />
          </div>
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 flex-1" onClick={() => setHoldNoteOpen(false)}>
              Cancelar
            </Button>
            <Button variant="outline" className="h-11 flex-1" onClick={() => confirmHoldSale("")}>
              Sin nota
            </Button>
            <Button className="h-11 flex-1" onClick={() => confirmHoldSale(holdNote)}>
              Apartar
            </Button>
          </div>
        </ResponsiveDialogContent>
      </ResponsiveDialog>

      {/* ===== Success overlay ===== */}
      {successData && (
        <PosVentaExito
          venta={successData}
          cobro={successCobro}
          onClose={handleSuccessClose}
          onPrint={() => {
            if (printer.connected) void printTicket(successData).then(setTicketImpreso)
            else printTicketHTML(successData)
          }}
          printer={{ connected: printer.connected, printing, impreso: ticketImpreso }}
          puedeGenerarRemito={isAdmin}
          facturacion={{
            disponible: facturacionDisponible,
            emitiendo: emitiendoFE,
            comprobante: comprobanteFE,
            error: errorFE,
            onEmitir: handleEmitirFactura,
          }}
          plantillaCorta={plantillaCorta}
          countryCode={pais}
          buildManualWhatsAppUrl={buildManualWhatsAppUrl}
        />
      )}
    </div>
  )
}

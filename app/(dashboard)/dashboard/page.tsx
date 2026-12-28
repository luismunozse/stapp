import { sesionConSucursalVigente } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { PageShell } from "@/components/ui/page-shell"
import { ClipboardList, Users, Package, DollarSign, Shield, ShoppingCart, TrendingUp, CheckCircle, AlertTriangle, Clock, Wrench } from "lucide-react"
import { formatCurrency } from "@/lib/utils"
import type { CurrencyCode } from "@/lib/currency"
import { redirect } from "next/navigation"
import Link from "next/link"
import { QuickActions } from "@/components/dashboard/quick-actions"
import { StatCard, type StatCardProps } from "@/components/dashboard/stat-card"
import { AlertItem } from "@/components/dashboard/alert-item"
import { OnboardingPanel } from "@/components/dashboard/onboarding-panel"
import { SetupChecklist } from "@/components/onboarding/setup-checklist"
import { DolarWidget } from "@/components/cotizacion-dolar"
import {
  OrdenesRecientes,
  DashboardCharts,
} from "@/components/dashboard"
import { WhatsNewModal } from "@/components/whats-new-modal"
import { NpsSurvey } from "@/components/nps-survey"
import { unstable_cache } from "next/cache"
import {
  consultarDatosDashboard,
  DatosIncompletos,
  diaDeLaOrg,
  remitosSinCobro,
  ultimos7Dias,
  type DatosDashboard,
} from "@/lib/dashboard/datos"
import { BLOQUES_DE_ACCIONES, fallasALaVista, nombrarFallas, type BloqueInicio } from "@/lib/dashboard/fallas"
import { AvisoDatosIncompletos } from "@/components/dashboard/aviso-datos-incompletos"
import { diasParaVencer } from "@/lib/ordenes/vencimiento"
import { DEFAULT_TIMEZONE, dayRangeUtc, getZonedParts, monthRangeUtc, todayInTimeZone } from "@/lib/timezone"
import { calcularCambio, etiquetaRango, mismosDiasDelMesAnterior } from "@/lib/finanzas/comparacion-periodo"
import { textoVencimiento } from "@/lib/garantias/estado"
import { resolverAlcanceOrdenesDeSesion } from "@/lib/ordenes/alcance-lectura"
import { countRealOrders } from "@/lib/onboarding/practica"
import { HeroMetric } from "@/components/dashboard/hero-metric"
import { ActionStrip, buildAdminActions, contarOrdenes } from "@/components/dashboard/action-strip"
import { ordenesHref } from "@/lib/ordenes/filtros-url"
import { ESTADOS_ORDEN } from "@/lib/estado-orden-ui"
import type { EstadoOrden } from "@/types"

// Cachear datos del dashboard por 2 minutos
// Cache key = args: organizationId + the order read scope (branch, and user id
// for a technician), so branch-scoped users never share an entry with ADMIN.
const getDashboardDataGuardado = unstable_cache(
  async (...args: Parameters<typeof consultarDatosDashboard>) => {
    const datos = await consultarDatosDashboard(...args)
    if (datos.fallas.length > 0) throw new DatosIncompletos(datos)
    return datos
  },
  ["dashboard-data", "by-org"],
  { revalidate: 120, tags: ["dashboard"] }
)

/** Con fallas devuelve lo que se pudo leer, sin guardarlo: al reintentar se vuelve a consultar. */
async function getDashboardData(...args: Parameters<typeof consultarDatosDashboard>): Promise<DatosDashboard> {
  try {
    return await getDashboardDataGuardado(...args)
  } catch (error) {
    if (error instanceof DatosIncompletos) return error.datos
    throw error
  }
}

/** Lo que va en lugar de un número que no se pudo leer. */
const SIN_DATO = "—"

export default async function DashboardPage() {
  const session = await sesionConSucursalVigente()
  if (!session || !session.user?.organizationId) {
    redirect("/login")
  }

  const organizationId = session.user.organizationId
  const userRole = session.user.role || "TECNICO"
  const userId = session.user.id
  const isAdmin = userRole === "ADMIN"
  const isVendedor = userRole === "VENDEDOR"
  const isTecnico = userRole === "TECNICO"

  // Obtener la última versión vista por el usuario (sin caché, es por usuario)
  // También leemos `nombre` directo de la BD en vez de confiar en session.user.name,
  // porque el JWT cookie no siempre se refresca después de un cambio de nombre
  // (NextAuth v5 beta + auto-refresh path no actualiza name) y queremos que el
  // "Bienvenido, X" del dashboard refleje siempre el nombre actual.
  const { data: userData } = await supabaseAdmin
    .from("users")
    .select("last_seen_version, nombre")
    .eq("id", session.user.id)
    .single()
  const lastSeenVersion: string | null = userData?.last_seen_version ?? null
  const currentUserName: string = userData?.nombre || session.user?.name || "Usuario"

  // Obtener moneda de la organización y estado de onboarding
  const { data: orgData, error: orgError } = await supabaseAdmin
    .from("organizations")
    .select("moneda, zona_horaria, onboarding_completed, pais")
    .eq("id", organizationId)
    .single()
  // Sin la moneda y la zona, todos los importes saldrían en pesos y con otro "hoy".
  if (orgError && orgError.code !== "PGRST116") throw new Error("No se pudo leer el negocio", { cause: orgError })
  const moneda = (orgData?.moneda || "ARS") as CurrencyCode
  // "Hoy" y "este mes" son días calendario de la organización, no del servidor (UTC).
  const zonaHoraria = orgData?.zona_horaria || DEFAULT_TIMEZONE
  const ahoraOrg = getZonedParts(new Date(), zonaHoraria)
  const inicioHoyOrg = new Date(dayRangeUtc(todayInTimeZone(zonaHoraria), zonaHoraria).desde)
  const inicioMesOrg = monthRangeUtc(ahoraOrg.year, ahoraOrg.month, zonaHoraria).desde
  const esArgentina = (orgData?.pais ?? "AR") === "AR"

  // Redirect a onboarding si no fue completado (solo para admins con < 5 órdenes
  // reales: la orden de práctica del wizard no cuenta)
  if (orgData && orgData.onboarding_completed === false && session.user?.role === "ADMIN") {
    // A failed count lands the admin in the wizard, as before.
    const orderCount = await countRealOrders(organizationId).catch(() => 0)

    if (orderCount < 5) {
      redirect("/onboarding")
    } else {
      // Si ya tienen 5+ órdenes, marcar onboarding como completado automáticamente
      await supabaseAdmin
        .from("organizations")
        .update({ onboarding_completed: true })
        .eq("id", organizationId)
    }
  }

  // Lo propio del técnico o del vendedor que no se pudo leer.
  const fallasPropias: BloqueInicio[] = []

  // Datos específicos por rol (sin caché, por usuario)
  let misOrdenesActivas = 0
  let misOrdenesCompletadas = 0
  let misVentasHoyTotal = 0
  let misVentasHoyCount = 0
  let misVentasMesTotal = 0
  let misVentasMesCount = 0
  let misOrdenesRecientes: any[] = []

  let misSinDiagnostico = 0
  let misEsperandoRepuesto = 0
  let misVencidas: any[] = []
  let avgDiasResolucion: number | null = null

  if (isTecnico) {
    const primerDiaMes = inicioMesOrg
    // Vencida = el día prometido ya terminó en la zona de la organización.
    const hoyIso = inicioHoyOrg.toISOString()
    const [activas, completadas, recientes, sinDiagnostico, esperandoRepuesto, vencidas, completadasConFecha] = await Promise.all([
      supabaseAdmin
        .from("ordenes_servicio")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("tecnico_id", userId)
        .in("estado", ["RECIBIDO", "EN_DIAGNOSTICO", "PRESUPUESTADO", "APROBADO", "EN_REPARACION", "ESPERANDO_REPUESTO"]),
      supabaseAdmin
        .from("ordenes_servicio")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("tecnico_id", userId)
        .in("estado", ["REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO"])
        .gte("fecha_ingreso", primerDiaMes.toISOString()),
      supabaseAdmin
        .from("ordenes_servicio")
        .select(`id, numero_orden, codigo_orden, dispositivo, estado, fecha_ingreso, fecha_prometida, clientes (nombre)`)
        .eq("organization_id", organizationId)
        .eq("tecnico_id", userId)
        .order("fecha_ingreso", { ascending: false })
        .limit(5),
      supabaseAdmin
        .from("ordenes_servicio")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("tecnico_id", userId)
        .eq("estado", "RECIBIDO"),
      supabaseAdmin
        .from("ordenes_servicio")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("tecnico_id", userId)
        .eq("estado", "ESPERANDO_REPUESTO"),
      supabaseAdmin
        .from("ordenes_servicio")
        .select(`id, numero_orden, codigo_orden, dispositivo, estado, fecha_prometida, clientes (nombre)`)
        .eq("organization_id", organizationId)
        .eq("tecnico_id", userId)
        .in("estado", ["RECIBIDO", "EN_DIAGNOSTICO", "PRESUPUESTADO", "APROBADO", "EN_REPARACION", "ESPERANDO_REPUESTO"])
        .lt("fecha_prometida", hoyIso)
        .not("fecha_prometida", "is", null)
        .order("fecha_prometida", { ascending: true }),
      supabaseAdmin
        .from("ordenes_servicio")
        .select("fecha_ingreso, fecha_completado")
        .eq("organization_id", organizationId)
        .eq("tecnico_id", userId)
        .in("estado", ["REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO"])
        .not("fecha_completado", "is", null)
        .gte("fecha_ingreso", primerDiaMes.toISOString()),
    ])
    if ([activas, completadas, recientes, sinDiagnostico, esperandoRepuesto, vencidas, completadasConFecha].some((r) => r.error)) {
      fallasPropias.push("misOrdenes")
    }
    misOrdenesActivas = activas.count || 0
    misOrdenesCompletadas = completadas.count || 0
    misSinDiagnostico = sinDiagnostico.count || 0
    misEsperandoRepuesto = esperandoRepuesto.count || 0
    misVencidas = (vencidas.data || []).map((o: any) => ({
      id: o.id,
      numeroOrden: o.numero_orden,
      codigoOrden: o.codigo_orden,
      dispositivo: o.dispositivo,
      estado: o.estado,
      fechaPrometida: o.fecha_prometida,
      cliente: o.clientes?.nombre || "Sin cliente",
      diasAtraso: -(diasParaVencer(o.fecha_prometida, o.estado, zonaHoraria) ?? 0),
    }))
    const completadasConFechaData = completadasConFecha.data || []
    if (completadasConFechaData.length > 0) {
      const totalDias = completadasConFechaData.reduce((sum: number, o: any) => {
        const dias = Math.floor((new Date(o.fecha_completado).getTime() - new Date(o.fecha_ingreso).getTime()) / (1000 * 60 * 60 * 24))
        return sum + dias
      }, 0)
      avgDiasResolucion = Math.round(totalDias / completadasConFechaData.length)
    }
    misOrdenesRecientes = (recientes.data || []).map((orden: any) => ({
      id: orden.id,
      numeroOrden: orden.numero_orden,
      codigoOrden: orden.codigo_orden,
      cliente: orden.clientes?.nombre || "Sin cliente",
      dispositivo: orden.dispositivo,
      estado: orden.estado,
      fechaIngreso: orden.fecha_ingreso,
    }))
  }

  if (isVendedor) {
    const primerDiaMes = inicioMesOrg
    const hoyInicio = inicioHoyOrg
    const [ventasHoy, ventasMes] = await Promise.all([
      supabaseAdmin
        .from("ventas")
        .select("id, total")
        .eq("organization_id", organizationId)
        .eq("vendedor_id", userId)
        .eq("estado", "COMPLETADA")
        .gte("created_at", hoyInicio.toISOString()),
      supabaseAdmin
        .from("ventas")
        .select("id, total")
        .eq("organization_id", organizationId)
        .eq("vendedor_id", userId)
        .eq("estado", "COMPLETADA")
        .gte("created_at", primerDiaMes.toISOString()),
    ])
    if (ventasHoy.error || ventasMes.error) fallasPropias.push("misVentas")
    const ventasHoyData = ventasHoy.data as { total: number }[] | null
    misVentasHoyTotal = ventasHoyData?.reduce((sum, v) => sum + (v.total || 0), 0) || 0
    misVentasHoyCount = ventasHoyData?.length || 0
    const ventasMesData = ventasMes.data as { total: number }[] | null
    misVentasMesTotal = ventasMesData?.reduce((sum, v) => sum + (v.total || 0), 0) || 0
    misVentasMesCount = ventasMesData?.length || 0
  }

  // ADMIN keeps the org-wide numbers (the branch switcher never narrowed this page).
  // Everyone else sees order-derived numbers for their current branch (a technician
  // also for orders assigned to them elsewhere).
  const alcanceOrdenes = isAdmin
    ? ({ tipo: "todas" } as const)
    : await resolverAlcanceOrdenesDeSesion({
        role: userRole,
        userId,
        userSucursalId: session.user.sucursalId ?? null,
      })

  // Obtener datos del dashboard con caché (2 minutos)
  const {
    totalOrdenesResult,
    ordenesPendientesResult,
    totalClientesResult,
    itemsBajoStockResult,
    ingresosMensualesResult,
    garantiasPorVencer,
    reclamosAbiertos,
    ordenesPorEstadoResult,
    ingresosUltimos7DiasResult,
    ordenesRecientesResult,
    ventasHoyResult,
    facturasHoyResult,
    cobrosOrdenHoyResult,
    ventasMesResult,
    ventasUltimos7DiasResult,
    ordenesPorTecnicoResult,
    ordenesPendienteCobroResult,
    ordenesFechaVencidaResult,
    cobrosOrdenMesResult,
    cobrosOrdenUltimos7DiasResult,
    ordenesMesAnteriorResult,
    ingresosMesAnteriorResult,
    ventasMesAnteriorResult,
    cobrosMesAnteriorResult,
    clientesMesAnteriorResult,
    ordenesCobradas,
    hace7Dias,
    fallas: fallasGenerales,
  } = await getDashboardData(organizationId, alcanceOrdenes, zonaHoraria)
  const fallas = fallasALaVista([...fallasGenerales, ...fallasPropias], userRole)
  const falla = (...bloques: BloqueInicio[]) => bloques.some((b) => fallas.includes(b))
  /** El número, o "—" si su lectura falló. */
  const dato = (bloque: BloqueInicio, valor: string) => (falla(bloque) ? SIN_DATO : valor)

  // Procesar datos básicos
  const totalOrdenes = totalOrdenesResult.count || 0
  const ordenesPendientes = ordenesPendientesResult.count || 0
  const totalClientes = totalClientesResult.count || 0
  const itemsBajoStock = itemsBajoStockResult.count || 0
  // Dedupe: si una orden ya tiene cobros directos (en el período o en otro), no
  // contar su factura (representan el mismo servicio). cobros_orden es la fuente
  // de verdad porque refleja dinero efectivamente recibido.
  const cobrosOrdenMesData = (cobrosOrdenMesResult.data as { monto: number; orden_id: string }[] | null) || []
  const facturasData = ingresosMensualesResult.data as { total: number; orden_id: string }[] | null
  const ingresosFacturas = remitosSinCobro(facturasData, cobrosOrdenMesData, ordenesCobradas)
    .reduce((sum, f) => sum + Number(f.total || 0), 0)
  const ingresosVentasMes = (ventasMesResult.data as { total: number }[] | null)?.reduce((sum, v) => sum + Number(v.total || 0), 0) || 0
  const ingresosCobrosOrdenMes = cobrosOrdenMesData.reduce((sum, c) => sum + Number(c.monto || 0), 0)
  const ingresos = ingresosFacturas + ingresosVentasMes + ingresosCobrosOrdenMes

  // --- Comparativa mes anterior ---
  const clientesMesAnterior = clientesMesAnteriorResult.count || 0
  const ingresosMesAnteriorData = ingresosMesAnteriorResult.data as { total: number; orden_id: string }[] | null
  const cobrosMesAnteriorData = (cobrosMesAnteriorResult.data as { monto: number; orden_id: string }[] | null) || []
  const ingresosFacturasAnt = remitosSinCobro(ingresosMesAnteriorData, cobrosMesAnteriorData, ordenesCobradas)
    .reduce((sum, f) => sum + Number(f.total || 0), 0)
  const ingresosVentasAnt = (ventasMesAnteriorResult.data as { total: number }[] | null)?.reduce((sum, v) => sum + Number(v.total || 0), 0) || 0
  const ingresosCobrosAnt = cobrosMesAnteriorData.reduce((sum, c) => sum + Number(c.monto || 0), 0)
  const ingresosMesAnterior = ingresosFacturasAnt + ingresosVentasAnt + ingresosCobrosAnt

  // Helper para calcular variación porcentual
  function pctChange(current: number, previous: number): { pct: number; direction: "up" | "down" | "neutral" } | null {
    if (previous === 0 && current === 0) return null
    if (previous === 0) return { pct: 100, direction: "up" }
    const pct = Math.round(((current - previous) / previous) * 100)
    return { pct: Math.abs(pct), direction: pct > 0 ? "up" : pct < 0 ? "down" : "neutral" }
  }

  // Contra los mismos días del mes anterior, y la pantalla dice cuáles.
  const hoyOrg = todayInTimeZone(zonaHoraria)
  const ingresosChange = calcularCambio(
    ingresos,
    ingresosMesAnterior,
    etiquetaRango(mismosDiasDelMesAnterior(hoyOrg), hoyOrg)
  )
  const clientesChange = pctChange(totalClientes, clientesMesAnterior)

  // Procesar órdenes por estado
  const ordenesPorEstado = Object.fromEntries(
    ESTADOS_ORDEN.map((estado) => [estado, 0])
  ) as Record<EstadoOrden, number>
  ordenesPorEstadoResult.data?.forEach((orden: { estado: string }) => {
    if (orden.estado in ordenesPorEstado) {
      ordenesPorEstado[orden.estado as keyof typeof ordenesPorEstado]++
    }
  })

  // Procesar ingresos últimos 7 días
  const ingresosMap: Record<string, number> = {}
  // Inicializar los últimos 7 días con 0
  // Días calendario de la organización: agrupando por día UTC, lo cobrado
  // después de las 21:00 de Argentina caía en la barra del día siguiente.
  for (const key of ultimos7Dias(zonaHoraria)) {
    ingresosMap[key] = 0
  }
  const cobros7d = (cobrosOrdenUltimos7DiasResult.data as { monto: number; orden_id: string; created_at: string }[] | null) || []
  // Sumar los ingresos de facturas (excluyendo las que ya tienen cobro directo)
  const facturas7d = ingresosUltimos7DiasResult.data as { total: number; fecha: string; orden_id: string }[] | null
  remitosSinCobro(facturas7d, cobros7d, ordenesCobradas).forEach((factura) => {
    const key = diaDeLaOrg(factura.fecha, zonaHoraria)
    if (key in ingresosMap) {
      ingresosMap[key] += Number(factura.total || 0)
    }
  })
  // Sumar los ingresos de ventas
  ventasUltimos7DiasResult.data?.forEach((venta: { total: number; created_at: string }) => {
    const key = diaDeLaOrg(venta.created_at, zonaHoraria)
    if (key in ingresosMap) {
      ingresosMap[key] += Number(venta.total || 0)
    }
  })
  // Sumar los cobros directos a órdenes (sin factura)
  cobros7d.forEach((cobro) => {
    const key = diaDeLaOrg(cobro.created_at, zonaHoraria)
    if (key in ingresosMap) {
      ingresosMap[key] += Number(cobro.monto || 0)
    }
  })
  const ingresosUltimos7Dias = Object.entries(ingresosMap).map(([fecha, total]) => ({
    fecha,
    total,
  }))
  const totalIngresos7Dias = ingresosUltimos7Dias.reduce((sum, d) => sum + d.total, 0)

  // Procesar órdenes recientes
  const ordenesRecientes = (ordenesRecientesResult.data || []).map((orden: any) => ({
    id: orden.id,
    numeroOrden: orden.numero_orden,
    codigoOrden: orden.codigo_orden,
    cliente: orden.clientes?.nombre || "Sin cliente",
    dispositivo: orden.dispositivo,
    estado: orden.estado,
    fechaIngreso: orden.fecha_ingreso,
  }))

  // Procesar órdenes por técnico
  const tecnicosMap: Record<string, { nombre: string; ordenes: number; completadas: number }> = {}
  ordenesPorTecnicoResult.data?.forEach((orden: any) => {
    const tecnicoId = orden.tecnico_id
    const nombre = orden.users?.nombre || "Sin nombre"
    if (!tecnicosMap[tecnicoId]) {
      tecnicosMap[tecnicoId] = { nombre, ordenes: 0, completadas: 0 }
    }
    if (["REPARADO", "ENTREGADO", "ENTREGADO_SIN_REPARACION", "ENTREGADO_SIN_COBRO"].includes(orden.estado)) {
      tecnicosMap[tecnicoId].completadas++
    } else {
      tecnicosMap[tecnicoId].ordenes++
    }
  })
  const ordenesPorTecnico = Object.values(tecnicosMap)

  // Procesar deuda pendiente con antigüedad
  const ordenesPendienteCobro = (ordenesPendienteCobroResult?.data || []).map((o: any) => {
    const pendiente = (parseFloat(o.costo_final || 0)) - (parseFloat(o.descuento_cobro || 0)) - (parseFloat(o.total_cobrado || 0))
    const diasDesdeIngreso = Math.floor((Date.now() - new Date(o.fecha_ingreso).getTime()) / (1000 * 60 * 60 * 24))
    return {
      id: o.id,
      numeroOrden: o.numero_orden,
      codigoOrden: o.codigo_orden,
      cliente: o.clientes?.nombre || "Sin cliente",
      pendiente,
      dias: diasDesdeIngreso,
      estado: o.estado,
    }
  }).filter((o: any) => o.pendiente > 0)

  const totalDeudaPendiente = ordenesPendienteCobro.reduce((sum: number, o: any) => sum + o.pendiente, 0)
  const deuda30dias = ordenesPendienteCobro.filter((o: any) => o.dias <= 30)
  const deuda60dias = ordenesPendienteCobro.filter((o: any) => o.dias > 30 && o.dias <= 60)
  const deuda90dias = ordenesPendienteCobro.filter((o: any) => o.dias > 60)

  // SLA: Órdenes con fecha prometida vencida
  const ordenesFechaVencida = (ordenesFechaVencidaResult?.data || []).map((o: any) => ({
    id: o.id,
    numeroOrden: o.numero_orden,
    codigoOrden: o.codigo_orden,
    dispositivo: o.dispositivo,
    estado: o.estado,
    fechaPrometida: o.fecha_prometida,
    cliente: o.clientes?.nombre || "Sin cliente",
    diasAtraso: -(diasParaVencer(o.fecha_prometida, o.estado, zonaHoraria) ?? 0),
  }))

  // Procesar ingresos de hoy (ventas + facturas + cobros de órdenes)
  const ventasHoyData = ventasHoyResult.data as { total: number }[] | null
  const ventasHoyTotal = ventasHoyData?.reduce((sum, v) => sum + (v.total || 0), 0) || 0
  const cobrosOrdenHoyData = (cobrosOrdenHoyResult.data as { monto: number; orden_id: string }[] | null) || []
  const facturasHoyData = facturasHoyResult.data as { total: number; orden_id: string }[] | null
  const ingresosFacturasHoy = remitosSinCobro(facturasHoyData, cobrosOrdenHoyData, ordenesCobradas)
    .reduce((sum, f) => sum + Number(f.total || 0), 0)
  const ingresosCobrosOrdenHoy = cobrosOrdenHoyData.reduce((sum, c) => sum + Number(c.monto || 0), 0)
  const ingresosHoyTotal = ventasHoyTotal + ingresosFacturasHoy + ingresosCobrosOrdenHoy
  const ventasMesData = ventasMesResult.data as { total: number }[] | null
  const ventasMesTotal = ventasMesData?.reduce((sum, v) => sum + (v.total || 0), 0) || 0
  const ventasMesCount = ventasMesData?.length || 0

  // Stats filtrados por rol. `tone` usa el sistema semántico (info/success/
  // warning/danger) en vez del arcoíris de colores hardcodeados anterior.
  // Admin: only secondary KPIs — hero income + action concerns render separately.
  const adminStats: StatCardProps[] = [
    {
      title: "Órdenes pendientes",
      value: dato("ordenes", ordenesPendientes.toString()),
      description: `${dato("ordenes", totalOrdenes.toString())} totales`,
      icon: ClipboardList,
      tone: "info",
      href: ordenesHref({ filtro: "activas" }),
      compact: true,
    },
    {
      title: "Clientes",
      value: dato("clientes", totalClientes.toString()),
      description: "Total registrados",
      icon: Users,
      tone: "success",
      href: "/clientes",
      change: falla("clientes", "comparacion") ? undefined : clientesChange,
      compact: true,
    },
  ]

  const vendedorStats: StatCardProps[] = [
    {
      title: "Órdenes pendientes",
      value: dato("ordenes", ordenesPendientes.toString()),
      description: `${dato("ordenes", totalOrdenes.toString())} totales`,
      icon: ClipboardList,
      tone: "info",
      href: ordenesHref({ filtro: "activas" }),
    },
    {
      title: "Clientes",
      value: dato("clientes", totalClientes.toString()),
      description: "Total registrados",
      icon: Users,
      tone: "success",
      href: "/clientes",
    },
    {
      title: "Mis ventas de hoy",
      value: dato("misVentas", formatCurrency(misVentasHoyTotal, moneda)),
      description: falla("misVentas") ? undefined : `${misVentasHoyCount} venta${misVentasHoyCount !== 1 ? "s" : ""}`,
      icon: ShoppingCart,
      tone: "success",
      href: "/ventas",
    },
    {
      title: "Mis ventas del mes",
      value: dato("misVentas", formatCurrency(misVentasMesTotal, moneda)),
      description: falla("misVentas")
        ? undefined
        : `${misVentasMesCount} ${misVentasMesCount === 1 ? "venta completada" : "ventas completadas"}`,
      icon: TrendingUp,
      tone: "default",
      href: "/ventas",
    },
  ]

  const tecnicoStats: StatCardProps[] = [
    {
      title: "Mis órdenes activas",
      value: dato("misOrdenes", misOrdenesActivas.toString()),
      description: "Asignadas a mí",
      icon: ClipboardList,
      tone: "info",
      href: ordenesHref({ filtro: "activas" }),
    },
    {
      title: "Sin diagnóstico",
      value: dato("misOrdenes", misSinDiagnostico.toString()),
      description: "Requieren atención",
      icon: AlertTriangle,
      tone: misSinDiagnostico > 0 ? "warning" : "success",
      urgent: misSinDiagnostico > 0,
      href: ordenesHref({ estado: "RECIBIDO" }),
    },
    {
      title: "Esperando repuesto",
      value: dato("misOrdenes", misEsperandoRepuesto.toString()),
      description: "En espera de piezas",
      icon: Clock,
      tone: misEsperandoRepuesto > 0 ? "warning" : "success",
      href: ordenesHref({ estado: "ESPERANDO_REPUESTO" }),
    },
    {
      title: "Completadas (mes)",
      value: dato("misOrdenes", misOrdenesCompletadas.toString()),
      description: avgDiasResolucion !== null ? `Prom. ${avgDiasResolucion} día${avgDiasResolucion !== 1 ? "s" : ""}` : "Reparadas/entregadas",
      icon: CheckCircle,
      tone: "success",
      href: "/ordenes",
    },
  ]

  const stats = isTecnico ? tecnicoStats : isVendedor ? vendedorStats : adminStats

  const adminActions = isAdmin
    ? buildAdminActions({
        moneda,
        cobrosCount: ordenesPendienteCobro.length,
        deudaTotal: totalDeudaPendiente,
        slaVencidasCount: ordenesFechaVencida.length,
        garantiasCount: garantiasPorVencer.total,
        reclamosAbiertosCount: reclamosAbiertos ?? 0,
        stockBajoCount: itemsBajoStock,
      })
    : []

  return (
    <PageShell
      title="Inicio"
      description={`Bienvenido, ${currentUserName}`}
      actions={isAdmin && esArgentina ? <DolarWidget variant="header" /> : undefined}
    >
      {fallas.length > 0 && <AvisoDatosIncompletos que={nombrarFallas(fallas)} />}

      {/* Setup checklist (oculto al 100%) — guía nuevos/inactivos a su primera orden */}
      {isAdmin && <SetupChecklist />}

      {/* Onboarding para cuentas nuevas */}
      {isAdmin && totalOrdenes === 0 && !falla("ordenes") && (
        <OnboardingPanel
          hasConfig={!!orgData?.zona_horaria}
          hasTecnicos={ordenesPorTecnico.length > 0}
          hasOrdenes={totalOrdenes > 0}
        />
      )}

      {/* Acciones Rápidas */}
      {isAdmin && (
        <QuickActions />
      )}

      {/* Hero income metric + action strip — admin only */}
      {isAdmin && (
        <>
          <HeroMetric
            title="Ingresos del mes"
            value={dato("ingresos", formatCurrency(ingresos, moneda))}
            change={falla("ingresos", "comparacion") ? undefined : ingresosChange}
            secondaryLabel="Hoy"
            secondaryValue={dato("ingresos", formatCurrency(ingresosHoyTotal, moneda))}
            sparkline={falla("ingresos") ? [] : ingresosUltimos7Dias.map((d) => d.total)}
          />
          <ActionStrip items={adminActions} incompleto={falla(...BLOQUES_DE_ACCIONES)} />
        </>
      )}

      {/* Stats Cards */}
      <div className={`grid gap-3 sm:gap-4 grid-cols-2 ${isTecnico ? "lg:grid-cols-4" : isVendedor ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        {stats.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </div>

      {/* Gráficos con lazy loading (Recharts) + Órdenes recientes - Solo Admin */}
      {isAdmin && falla("graficos", "ingresos") && !falla("ordenes") && (
        <OrdenesRecientes ordenes={ordenesRecientes} />
      )}
      {isAdmin && !falla("graficos", "ingresos") && (
        <DashboardCharts
          ordenesPorEstado={ordenesPorEstado}
          ingresosUltimos7Dias={ingresosUltimos7Dias}
          totalIngresos7Dias={totalIngresos7Dias}
          ordenesPorTecnico={ordenesPorTecnico}
        >
          {!falla("ordenes") && <OrdenesRecientes ordenes={ordenesRecientes} />}
        </DashboardCharts>
      )}

      {/* Vendedor y Técnico: solo órdenes recientes */}
      {isVendedor && !falla("ordenes") && (
        <OrdenesRecientes ordenes={ordenesRecientes} />
      )}
      {isTecnico && !falla("misOrdenes") && (
        <OrdenesRecientes ordenes={misOrdenesRecientes} />
      )}

      {/* Alertas y Widget Dólar — solo para vendedor/técnico (admin usa ActionStrip + header chip) */}
      {!isAdmin && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Alertas</CardTitle>
              <CardDescription>Notificaciones importantes</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {!isTecnico && garantiasPorVencer.total > 0 && (
                <AlertItem
                  tone="warning"
                  icon={Shield}
                  href="/garantias?tab=por-vencer"
                  title={`${garantiasPorVencer.total} garantía${garantiasPorVencer.total > 1 ? "s" : ""} por vencer`}
                >
                  {garantiasPorVencer.primeras.map((g) => (
                    <div key={g.id}>
                      {g.referencia.numero} - {g.cliente.nombre} - {g.descripcion}
                      <span className="ml-1 opacity-80">({textoVencimiento(g.diasRestantes).toLowerCase()})</span>
                    </div>
                  ))}
                  {garantiasPorVencer.total > garantiasPorVencer.primeras.length && (
                    <p className="text-xs opacity-80">
                      y {garantiasPorVencer.total - garantiasPorVencer.primeras.length} más...
                    </p>
                  )}
                </AlertItem>
              )}
              {!isTecnico && itemsBajoStock > 0 && (
                <AlertItem
                  tone="warning"
                  icon={Package}
                  href="/inventario"
                  title={`${itemsBajoStock} ${itemsBajoStock === 1 ? "ítem" : "ítems"} con stock bajo`}
                />
              )}
              {!isTecnico && ordenesPendientes > 0 && (
                <AlertItem
                  tone="info"
                  icon={ClipboardList}
                  href={ordenesHref({ filtro: "activas" })}
                  title={`${contarOrdenes(ordenesPendientes)} ${ordenesPendientes === 1 ? "pendiente" : "pendientes"}`}
                />
              )}
              {/* SLA: Órdenes con fecha vencida - Solo Admin */}
              {isAdmin && ordenesFechaVencida.length > 0 && (
                <AlertItem
                  tone="danger"
                  icon={ClipboardList}
                  title={`${contarOrdenes(ordenesFechaVencida.length)} con fecha prometida vencida`}
                >
                  {ordenesFechaVencida.slice(0, 3).map((o: any) => (
                    <Link
                      key={o.id}
                      href={`/ordenes/${o.id}`}
                      className="block hover:underline"
                    >
                      {o.codigoOrden || `#${o.numeroOrden}`} - {o.cliente}
                      <span className="ml-1 opacity-80">({o.diasAtraso} día{o.diasAtraso !== 1 ? "s" : ""} de atraso)</span>
                    </Link>
                  ))}
                  {ordenesFechaVencida.length > 3 && (
                    <p className="text-xs opacity-80">y {ordenesFechaVencida.length - 3} más...</p>
                  )}
                </AlertItem>
              )}
              {/* Deuda pendiente de cobro - Solo Admin */}
              {isAdmin && ordenesPendienteCobro.length > 0 && (
                <AlertItem
                  tone="warning"
                  icon={DollarSign}
                  title={`${contarOrdenes(ordenesPendienteCobro.length)} sin cobrar — ${formatCurrency(totalDeudaPendiente, moneda)}`}
                >
                  {deuda30dias.length > 0 && <div>0-30 días: {deuda30dias.length} ({formatCurrency(deuda30dias.reduce((s: number, o: any) => s + o.pendiente, 0), moneda)})</div>}
                  {deuda60dias.length > 0 && <div>31-60 días: {deuda60dias.length} ({formatCurrency(deuda60dias.reduce((s: number, o: any) => s + o.pendiente, 0), moneda)})</div>}
                  {deuda90dias.length > 0 && <div className="font-semibold">+60 días: {deuda90dias.length} ({formatCurrency(deuda90dias.reduce((s: number, o: any) => s + o.pendiente, 0), moneda)})</div>}
                </AlertItem>
              )}
              {/* Alertas específicas del técnico */}
              {isTecnico && misVencidas.length > 0 && (
                <AlertItem
                  tone="danger"
                  icon={AlertTriangle}
                  title={`${contarOrdenes(misVencidas.length)} con fecha prometida vencida`}
                >
                  {misVencidas.slice(0, 3).map((o: any) => (
                    <Link key={o.id} href={`/ordenes/${o.id}`} className="block hover:underline">
                      {o.codigoOrden || `#${o.numeroOrden}`} - {o.cliente}
                      <span className="ml-1 opacity-80">({o.diasAtraso} día{o.diasAtraso !== 1 ? "s" : ""} de atraso)</span>
                    </Link>
                  ))}
                  {misVencidas.length > 3 && (
                    <p className="text-xs opacity-80">y {misVencidas.length - 3} más...</p>
                  )}
                </AlertItem>
              )}
              {isTecnico && misEsperandoRepuesto > 0 && (
                <AlertItem
                  tone="info"
                  icon={Clock}
                  href={ordenesHref({ estado: "ESPERANDO_REPUESTO" })}
                  title={`${contarOrdenes(misEsperandoRepuesto)} esperando repuesto`}
                />
              )}
              {isTecnico && misSinDiagnostico > 0 && (
                <AlertItem
                  tone="warning"
                  icon={Wrench}
                  href={ordenesHref({ estado: "RECIBIDO" })}
                  title={`${contarOrdenes(misSinDiagnostico)} sin diagnóstico`}
                />
              )}
              {falla("misOrdenes", "ordenes", "garantias", "stock") && (
                <p className="text-sm text-muted-foreground">No pudimos revisar todas las alertas.</p>
              )}
              {isTecnico && !falla("misOrdenes") && misVencidas.length === 0 && misEsperandoRepuesto === 0 && misSinDiagnostico === 0 && (
                <p className="text-sm text-muted-foreground">No hay alertas pendientes</p>
              )}
              {!isTecnico && !falla("ordenes", "garantias", "stock") && ordenesPendientes === 0 && itemsBajoStock === 0 && garantiasPorVencer.total === 0 && ordenesFechaVencida.length === 0 && ordenesPendienteCobro.length === 0 && (
                <p className="text-sm text-muted-foreground">No hay alertas pendientes</p>
              )}
            </CardContent>
          </Card>
          {esArgentina && <DolarWidget />}
        </div>
      )}

      {/* Modal de novedades — se muestra si hay nueva versión */}
      <WhatsNewModal lastSeenVersion={lastSeenVersion} />

      {/* NPS Survey — se muestra cada 60 días */}
      <NpsSurvey />
    </PageShell>
  )
}

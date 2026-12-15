import { supabaseAdmin } from "@/lib/supabase"
import { soloVeSusVentas } from "@/lib/auth-utils"
import { sucursalParaLectura } from "@/lib/sucursal"
import { puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { escapeOrIlikeTerm } from "@/lib/pg-search"
import { DEFAULT_TIMEZONE, dayRangeUtc } from "@/lib/timezone"
import { aplicarFiltroCobro, esFiltroCobro } from "@/lib/ventas/cobro-pendiente"
import { ventasQueCoinciden } from "@/lib/ventas/buscar-producto"

/** Métodos de pago por los que se puede filtrar (ventas.metodo_pago). */
export const METODOS_PAGO_FILTRO = [
  "EFECTIVO",
  "TRANSFERENCIA",
  "TARJETA",
  "TARJETA_DEBITO",
  "TARJETA_CREDITO",
  "MERCADOPAGO",
  "OTRO",
] as const

interface Contexto {
  organizationId: string
  userId: string
  role: string | null
  userSucursalId: string | null
}

/**
 * Filtros de la lista de ventas (GET /api/ventas) a partir de sus parámetros,
 * resueltos una vez (sucursal, zona horaria, búsqueda) para aplicarlos a
 * cualquier consulta sobre `ventas`: el listado paginado y sus totales cuentan
 * exactamente lo mismo.
 *
 * Parámetros: estado, cobro, fechaDesde, fechaHasta, search, metodoPago,
 * vendedorId (este último solo lo respeta un ADMIN: los demás ven solo sus
 * ventas).
 */
export async function prepararFiltrosListado(searchParams: URLSearchParams, ctx: Contexto) {
  const estado = searchParams.get("estado") || ""
  const search = searchParams.get("search") || ""
  const fechaDesde = searchParams.get("fechaDesde") || ""
  const fechaHasta = searchParams.get("fechaHasta") || ""
  // "pendiente" (sin cobrar o parcial), "sin_cobrar" o "parcial"; otro valor no filtra.
  const cobro = searchParams.get("cobro")
  const metodoPagoParam = searchParams.get("metodoPago") || ""
  const metodoPago = (METODOS_PAGO_FILTRO as readonly string[]).includes(metodoPagoParam) ? metodoPagoParam : ""
  const vendedorId = searchParams.get("vendedorId") || ""

  const soloSuyas = soloVeSusVentas(ctx.role)

  // Sucursal (no-ADMIN: su sucursal fija; ADMIN: según cookie)
  const filtro = await sucursalParaLectura({ role: ctx.role, userSucursalId: ctx.userSucursalId })
  const sucursalId = !filtro.verTodas && filtro.sucursalId ? filtro.sucursalId : null

  // Fechas: días de la organización. "hasta" + "T23:59:59" sin offset se
  // leía como UTC y en Argentina dejaba afuera las ventas de 21 a 24 h.
  let desde: string | null = null
  let hasta: string | null = null
  if (fechaDesde || fechaHasta) {
    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("zona_horaria")
      .eq("id", ctx.organizationId)
      .single()
    const tz: string = org?.zona_horaria || DEFAULT_TIMEZONE
    const esDia = (f: string) => /^\d{4}-\d{2}-\d{2}$/.test(f)
    if (fechaDesde) desde = esDia(fechaDesde) ? dayRangeUtc(fechaDesde, tz).desde : fechaDesde
    if (fechaHasta) hasta = esDia(fechaHasta) ? dayRangeUtc(fechaHasta, tz).hasta : fechaHasta
  }

  // Teléfono del cliente: un TECNICO no lo recibe si la organización apagó el permiso (416).
  const verTelefono = await puedeVerTelefonoClientes(ctx.role, ctx.organizationId)

  let busqueda: string | null = null
  if (search) {
    // Escapado: una coma o un paréntesis en la búsqueda ("Pérez, Juan")
    // rompía el filtro .or() de PostgREST y el listado respondía 500.
    const termino = escapeOrIlikeTerm(search)
    const filters = termino
      ? [
          `cliente_nombre.ilike.%${termino}%`,
          // Quien no ve teléfonos no busca por teléfono: probar dígitos lo iría revelando.
          ...(verTelefono ? [`cliente_telefono.ilike.%${termino}%`] : []),
          `observaciones.ilike.%${termino}%`,
        ]
      : []

    // Si es un número, buscar también por numero_venta exacto
    if (/^\d+$/.test(search.trim())) {
      filters.push(`numero_venta.eq.${parseInt(search.trim(), 10)}`)
    }

    // También por producto (nombre en la venta o código de inventario) y
    // sin distinguir tildes: "modulo" encuentra "Módulo", "perez" a "Pérez".
    // El 98% de las ventas son a Consumidor Final, así que buscar solo por
    // cliente casi nunca encontraba la venta de un repuesto.
    if (termino) {
      const ids = await ventasQueCoinciden(ctx.organizationId, search, termino)
      if (ids.length > 0) filters.push(`id.in.(${ids.join(",")})`)
    }

    if (filters.length > 0) busqueda = filters.join(",")
  }

  // `any`: tipar el builder de supabase-js en forma genérica dispara
  // "Type instantiation is excessively deep" (TS2589).
  function aplicar(query: any): any {
    let q = query
    // Vendedores solo ven sus ventas
    if (soloSuyas) q = q.eq("vendedor_id", ctx.userId)
    else if (vendedorId) q = q.eq("vendedor_id", vendedorId)
    if (sucursalId) q = q.eq("sucursal_id", sucursalId)
    if (estado) q = q.eq("estado", estado)
    if (esFiltroCobro(cobro)) q = aplicarFiltroCobro(q, cobro)
    if (metodoPago) q = q.eq("metodo_pago", metodoPago)
    if (desde) q = q.gte("created_at", desde)
    if (hasta) q = q.lte("created_at", hasta)
    if (busqueda) q = q.or(busqueda)
    return q
  }

  return { aplicar, verTelefono }
}

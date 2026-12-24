import { NextRequest, NextResponse } from "next/server"
import { aplicarFiltroCobro, esFiltroCobro, type FiltroCobro } from "@/lib/ventas/cobro-pendiente"
import {
  requireAuth,
  requirePosAccess,
  soloVeSusVentas,
  hasInventarioAccess,
  resolveVendedoresHabilitados,
} from "@/lib/auth-utils"
import { puedeVerTelefonoClientes, sinTelefonoCliente } from "@/lib/telefono-cliente"
import { traerTodas } from "@/lib/supabase-paginar"
import { dayRangeUtc, todayInTimeZone } from "@/lib/timezone"
import { zonaHorariaDeOrganizacion } from "@/lib/notas-credito/listado"
import { escapeOrIlikeTerm } from "@/lib/pg-search"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura, type ResultadoLectura } from "@/lib/sucursal"
import { aplicarAlcanceOrdenes, resolverAlcanceOrdenes, type AlcanceOrdenes } from "@/lib/ordenes/alcance-lectura"
import { aplicarFiltrosOrdenes, condicionBusquedaOrdenes } from "@/lib/ordenes/filtros-consulta"
import { combinarOr } from "@/lib/sucursal-ordenes"
import {
  arrayToCSV,
  arrayToXLSX,
  type CSVColumn,
  ORDENES_COLUMNS,
  VENTAS_COLUMNS,
  CLIENTES_COLUMNS,
  inventarioColumns,
  pedidoColumns,
  GARANTIAS_COLUMNS,
} from "@/lib/csv-export"

type EntityType = "ordenes" | "ventas" | "clientes" | "inventario" | "garantias"

// Techo de filas por exportación. Se lee paginado: `.limit(10000)` a secas no
// pasa del tope de 1000 filas de PostgREST y el archivo salía cortado sin aviso.
const MAX_FILAS_EXPORT = 10000

// Techo de la selección exportable. El límite real de la query es 10000; esto
// corta antes para que un "seleccionar todo" sobre un catálogo grande no se
// convierta en un IN gigante.
const MAX_SELECCION_IDS = 2000

// Fallback del umbral de stock bajo cuando la org no lo tiene configurado.
// Mismo default que usa el RPC de reposición (migración 168).
const UMBRAL_STOCK_BAJO_DEFAULT = 5

const VALID_ENTITIES: EntityType[] = [
  "ordenes",
  "ventas",
  "clientes",
  "inventario",
  "garantias",
]

/** Exportaciones cuyas filas llevan el teléfono de un cliente. */
const ENTIDADES_CON_TELEFONO_CLIENTE = new Set(["ordenes", "ventas", "clientes", "garantias"])

interface ExportPayload {
  data: any[]
  columns: CSVColumn<any>[]
}

/**
 * GET /api/export/[entity]
 * Exporta los datos propios de la organización a CSV o XLSX.
 *
 * Portabilidad de datos: NO está gateado por plan. Cualquier organización
 * autenticada puede exportar SUS PROPIOS datos (org-scoped por organization_id),
 * en cualquier plan o estado de suscripción. El gate de plan se mantiene solo
 * para la exportación de reportes/analytics (/api/export/reportes).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ entity: string }> }
) {
  const { entity } = await params
  const filters = Object.fromEntries(request.nextUrl.searchParams.entries())
  return runExport(entity, filters)
}

/**
 * POST /api/export/[entity]
 * Misma exportación que el GET, pero con la selección en el body.
 *
 * Existe por longitud de URL: una selección de cientos de items no entra en
 * un query string (los ids son cuid, ~25 chars cada uno). El GET con `ids`
 * sigue andando para selecciones chicas.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ entity: string }> }
) {
  const { entity } = await params

  let body: { ids?: unknown; preset?: unknown; format?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Body inválido" }, { status: 400 })
  }

  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === "string" && id.length > 0)
    : []

  // Sin ids el POST no tiene sentido: exportar todo es el GET. Cortar acá
  // evita que una selección vacía baje el inventario entero por accidente.
  if (ids.length === 0) {
    return NextResponse.json(
      { error: "No hay items seleccionados" },
      { status: 400 }
    )
  }
  if (ids.length > MAX_SELECCION_IDS) {
    return NextResponse.json(
      { error: `La selección supera los ${MAX_SELECCION_IDS} items` },
      { status: 400 }
    )
  }

  const filters: Record<string, string> = { ids: ids.join(",") }
  if (typeof body.preset === "string") filters.preset = body.preset
  if (typeof body.format === "string") filters.format = body.format

  return runExport(entity, filters)
}

async function runExport(entity: string, filters: Record<string, string>) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    if (!VALID_ENTITIES.includes(entity as EntityType)) {
      return NextResponse.json(
        { error: `Entidad no válida: ${entity}` },
        { status: 400 }
      )
    }

    const format = (filters.format || "csv").toLowerCase()

    const lectura = await sucursalParaLectura({
      role,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    // Order-derived exports share the order list scope (single source of truth).
    const alcanceOrdenes = resolverAlcanceOrdenes({
      role,
      sucursalId: lectura.sucursalId,
      verTodas: lectura.verTodas,
      userId,
    })

    // Teléfono del cliente: un TECNICO no lo exporta si la organización apagó el permiso (416).
    const [verTelefono, zonaHoraria] = await Promise.all([
      puedeVerTelefonoClientes(role, organizationId!),
      zonaHorariaDeOrganizacion(organizationId!),
    ])

    let payload: ExportPayload
    switch (entity as EntityType) {
      case "ordenes":
        payload = await exportOrdenes(organizationId!, filters, alcanceOrdenes, zonaHoraria, verTelefono)
        break
      case "ventas": {
        // Las mismas reglas que el listado de ventas: un TECNICO sin acceso al
        // POS no exporta ventas y un VENDEDOR solo las suyas. Antes cualquier
        // usuario de la org bajaba todas.
        const pos = await requirePosAccess()
        if (pos.error) return pos.error
        payload = await exportVentas(organizationId!, filters, lectura, {
          soloVendedor: soloVeSusVentas(role) ? userId! : null,
          zonaHoraria,
        })
        break
      }
      case "clientes":
        payload = await exportClientes(organizationId!, filters, verTelefono)
        break
      case "inventario": {
        // El costo de compra sigue hasInventarioAccess, igual que los endpoints
        // de inventario. El round-trip a organizations solo hace falta para
        // VENDEDOR; los demás roles se resuelven sin consultar.
        const vendedoresHabilitados = role === "VENDEDOR"
          ? await resolveVendedoresHabilitados(organizationId!)
          : false
        const canViewCost = hasInventarioAccess(role, vendedoresHabilitados)
        payload = await exportInventario(organizationId!, filters, canViewCost)
        break
      }
      case "garantias":
        payload = await exportGarantias(organizationId!, filters, alcanceOrdenes)
        break
      default:
        return NextResponse.json(
          { error: "Entidad no soportada" },
          { status: 400 }
        )
    }

    // Sin permiso, el archivo sale sin la columna (una columna vacía invita a pensar que falta el
    // dato) y sin el valor en las filas.
    if (!verTelefono && ENTIDADES_CON_TELEFONO_CLIENTE.has(entity)) {
      payload = {
        data: sinTelefonoCliente(payload.data),
        columns: payload.columns.filter((c) => !/telefono/i.test(String(c.key))),
      }
    }

    // El pedido no es el inventario: que el archivo no se llame igual, o el
    // usuario termina mandándole al proveedor el dump equivocado.
    const basename = filters.preset === "pedido" ? "pedido" : entity

    if (format === "xlsx") {
      const buffer = await arrayToXLSX(payload.data, payload.columns, zonaHoraria)
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${basename}_${formatDateFilename(zonaHoraria)}.xlsx"`,
        },
      })
    }

    const csvContent = arrayToCSV(payload.data, payload.columns, zonaHoraria)
    return new NextResponse(csvContent, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${basename}_${formatDateFilename(zonaHoraria)}.csv"`,
      },
    })
  } catch (error) {
    console.error("Error exporting data:", error)
    return NextResponse.json(
      { error: "Error al exportar datos" },
      { status: 500 }
    )
  }
}

function formatDateFilename(zonaHoraria: string): string {
  return todayInTimeZone(zonaHoraria).replace(/-/g, "")
}

/**
 * desde/hasta son días ("YYYY-MM-DD") de la organización: `lte(hasta)` a secas
 * comparaba contra las 00:00 UTC y dejaba afuera todo el último día.
 */
function rangoDeDias(filters: Record<string, string>, zonaHoraria: string): { desde?: string; hasta?: string } {
  const dia = (f: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(f) ? dayRangeUtc(f, zonaHoraria) : { desde: f, hasta: f }
  return {
    ...(filters.desde ? { desde: dia(filters.desde).desde } : {}),
    ...(filters.hasta ? { hasta: dia(filters.hasta).hasta } : {}),
  }
}

async function exportOrdenes(
  organizationId: string,
  filters: Record<string, string>,
  alcance: AlcanceOrdenes,
  zonaHoraria: string,
  verTelefono: boolean
): Promise<ExportPayload> {
  const rango = rangoDeDias(filters, zonaHoraria)
  const busqueda = filters.search
    ? await condicionBusquedaOrdenes(filters.search, { organizationId, verTelefono })
    : ""

  const armar = () => {
    let query = supabaseAdmin
      .from("ordenes_servicio")
      .select(
        `
      *,
      cliente:clientes(nombre, telefono, email),
      tecnico:users!tecnico_id(nombre)
    `
      )
      .eq("organization_id", organizationId)
      .order("fecha_ingreso", { ascending: false })
      .order("id")

    // Same scope as the order list (technicians also get orders assigned to them).
    query = aplicarAlcanceOrdenes(query, alcance)

    // Los mismos filtros que la lista (app/api/ordenes): el archivo trae lo que se ve.
    const filtrada = aplicarFiltrosOrdenes(query, (nombre) => filters[nombre], zonaHoraria)
    query = filtrada.query
    const condicionesOr = combinarOr(...filtrada.or, busqueda)
    if (condicionesOr) query = query.or(condicionesOr)
    if (rango.desde) query = query.gte("fecha_ingreso", rango.desde)
    if (rango.hasta) query = query.lte("fecha_ingreso", rango.hasta)
    return query
  }

  const { data, error } = await traerTodas(armar, { maximo: MAX_FILAS_EXPORT })
  if (error) throw error
  return { data, columns: ORDENES_COLUMNS }
}

async function exportVentas(
  organizationId: string,
  filters: Record<string, string>,
  lectura: ResultadoLectura,
  opts: { soloVendedor: string | null; zonaHoraria: string }
): Promise<ExportPayload> {
  const rango = rangoDeDias(filters, opts.zonaHoraria)

  const armar = () => {
    let query = supabaseAdmin
      .from("ventas")
      .select(`*, vendedor:users!vendedor_id(nombre)`)
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .order("id")

    if (!lectura.verTodas && lectura.sucursalId)
      query = query.eq("sucursal_id", lectura.sucursalId)
    if (opts.soloVendedor) query = query.eq("vendedor_id", opts.soloVendedor)

    if (filters.estado) query = query.eq("estado", filters.estado)
    if (esFiltroCobro(filters.cobro ?? null)) query = aplicarFiltroCobro(query, filters.cobro as FiltroCobro)
    if (filters.metodoPago) query = query.eq("metodo_pago", filters.metodoPago)
    // El vendedor de los filtros solo vale para quien ve todas las ventas.
    if (filters.vendedorId && !opts.soloVendedor) query = query.eq("vendedor_id", filters.vendedorId)
    if (rango.desde) query = query.gte("created_at", rango.desde)
    if (rango.hasta) query = query.lte("created_at", rango.hasta)
    return query
  }

  // Paginado: `.limit(10000)` no pasa del tope de 1000 filas de PostgREST
  const { data, error } = await traerTodas(armar, { maximo: MAX_FILAS_EXPORT })
  if (error) throw error
  return { data, columns: VENTAS_COLUMNS }
}

async function exportClientes(
  organizationId: string,
  filters: Record<string, string>,
  verTelefono: boolean
): Promise<ExportPayload> {
  const busqueda = escapeOrIlikeTerm(filters.search || "")

  const armar = () => {
    let query = supabaseAdmin
      .from("clientes")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .order("id")

    if (busqueda) {
      // Quien no ve teléfonos no filtra por teléfono: probar dígitos lo iría revelando.
      query = query.or(
        verTelefono
          ? `nombre.ilike.%${busqueda}%,telefono.ilike.%${busqueda}%,email.ilike.%${busqueda}%`
          : `nombre.ilike.%${busqueda}%,email.ilike.%${busqueda}%`
      )
    }
    return query
  }

  const { data, error } = await traerTodas(armar, { maximo: MAX_FILAS_EXPORT })
  if (error) throw error
  return { data, columns: CLIENTES_COLUMNS }
}

async function exportInventario(
  organizationId: string,
  filters: Record<string, string>,
  canViewCost: boolean
): Promise<ExportPayload> {
  const esPedido = filters.preset === "pedido"

  // El pedido necesita el proveedor real (FK) y los umbrales por item para
  // sugerir la cantidad; el export genérico se queda con el select de siempre.
  const select = esPedido
    ? "id, codigo, nombre, categoria, stock, stock_minimo, stock_maximo, punto_reorden, precio_compra, proveedor, proveedores:proveedor_id(nombre)"
    : "*"

  const filtraBajoStock = filters.bajo_stock === "true"
  // El umbral de la organización hace falta para el pedido (antes era un 5 fijo).
  // "Bajo stock" ya no lo necesita: lo resuelve el campo calculado bajo_stock.
  const umbralOrg =
    esPedido ? await resolveUmbralStockBajo(organizationId) : UMBRAL_STOCK_BAJO_DEFAULT

  // Selección explícita del usuario. El .eq de organization_id de abajo se
  // mantiene, así que un id de otra org no devuelve nada (anti-IDOR).
  const ids = parseIds(filters.ids)

  const armar = () => {
    let query = supabaseAdmin
      .from("inventario")
      .select(select)
      .eq("organization_id", organizationId)
      // Los archivados no están en el listado: tampoco en el archivo.
      .is("deleted_at", null)
      .order("nombre", { ascending: true })
      .order("id")

    if (ids.length > 0) query = query.in("id", ids)

    if (filters.categoria) query = query.eq("categoria", filters.categoria)
    // Una categoría escrita de varias formas llega como lista JSON.
    const categorias = parsearListaCategorias(filters.categorias)
    if (categorias.length > 0) query = query.in("categoria", categorias)
    if (filters.tipo_dispositivo)
      query = query.eq("tipo_dispositivo", filters.tipo_dispositivo)
    if (filters.proveedor_id) {
      if (filters.proveedor_id === "none") {
        query = query.is("proveedor_id", null)
      } else {
        query = query.eq("proveedor_id", filters.proveedor_id)
      }
    }
    // Mínimo de cada ítem, o el umbral general (campo calculado, migración 441).
    if (filtraBajoStock) query = query.eq("bajo_stock", true)
    return query
  }

  const { data, error } = await traerTodas(armar, { maximo: MAX_FILAS_EXPORT })
  if (error) throw error

  if (esPedido) {
    return {
      data,
      columns: pedidoColumns(canViewCost, umbralOrg),
    }
  }

  return { data, columns: inventarioColumns(canViewCost) }
}

function parseIds(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
    .slice(0, MAX_SELECCION_IDS)
}

async function resolveUmbralStockBajo(organizationId: string): Promise<number> {
  const { data } = await supabaseAdmin
    .from("organizations")
    .select("umbral_stock_bajo")
    .eq("id", organizationId)
    .single()
  return data?.umbral_stock_bajo ?? UMBRAL_STOCK_BAJO_DEFAULT
}

async function exportGarantias(
  organizationId: string,
  filters: Record<string, string>,
  alcance: AlcanceOrdenes
): Promise<ExportPayload> {
  const armar = () => {
    let query = supabaseAdmin
      .from("garantias")
      .select(
        `
      *,
      ordenes_servicio!inner(
        numero_orden,
        dispositivo,
        cliente:clientes(nombre, telefono)
      )
    `
      )
      .eq("ordenes_servicio.organization_id", organizationId)
      .order("fecha_vencimiento", { ascending: true })
      .order("id")
    // Same scope as the warranty list: follows the order the warranty belongs to.
    // The embed is not aliased: the filters address it by its table name.
    query = aplicarAlcanceOrdenes(query, alcance, { referencedTable: "ordenes_servicio" })

    if (filters.estado) query = query.eq("estado", filters.estado)
    return query
  }

  const { data, error } = await traerTodas(armar, { maximo: MAX_FILAS_EXPORT })
  if (error) throw error
  const filteredData = data.filter((g: any) => g.ordenes_servicio !== null)
  return { data: filteredData, columns: GARANTIAS_COLUMNS }
}

/** `categorias` del export: un array JSON de textos; cualquier otra cosa se ignora. */
function parsearListaCategorias(valor: string | undefined): string[] {
  if (!valor) return []
  try {
    const lista = JSON.parse(valor)
    return Array.isArray(lista) ? lista.filter((c): c is string => typeof c === "string" && c.length > 0).slice(0, 50) : []
  } catch {
    return []
  }
}

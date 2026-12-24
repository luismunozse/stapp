import { NextResponse } from "next/server"
import { requireAuth, lazyInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import {
  getCookieSucursalId,
  resolveSucursalLectura,
  getDepositoDeSucursal,
  resolverDestinoVentaCacheado,
  derivarLecturaVenta,
  derivarAvisoAlcanceOrg,
  resolverIndicadorVentaCacheado,
} from "@/lib/sucursal"
import { camposDeVarianteParaPos, selectConFallback } from "@/lib/variantes"
import { adjuntarFotoDeRespaldo } from "@/lib/variantes-fotos"

// Today's selects, plus the variant columns (migration 355) as their own, first step.
const SELECT_VERTODAS =
  "id, codigo, nombre, stock, stock_reservado, precio_venta, precio_compra, trackea_series, dias_garantia_default, moneda"
const SELECT_DEPOSITO =
  "id, codigo, nombre, precio_venta, precio_compra, trackea_series, dias_garantia_default, moneda, inventario_depositos!inner(stock, stock_reservado, deposito_id)"
const COLUMNAS_VARIANTE = "grupo_id, atributos, imagen_url, grupo:inventario_grupos(nombre)"
// A typed search stays small; a group page (the POS variants sheet) holds a whole group.
const LIMITE_BUSQUEDA = 50
const LIMITE_GRUPO = 100
const SELECT_VERTODAS_CON_GRUPO = `${SELECT_VERTODAS}, ${COLUMNAS_VARIANTE}`
const SELECT_DEPOSITO_CON_GRUPO = `${SELECT_DEPOSITO}, ${COLUMNAS_VARIANTE}`
// Tasa de IVA del producto (migración 451): primer paso; sin la migración cae a los selects de hoy.
const SELECT_VERTODAS_CON_IVA = `${SELECT_VERTODAS_CON_GRUPO}, iva_tasa`
const SELECT_DEPOSITO_CON_IVA = `${SELECT_DEPOSITO_CON_GRUPO}, iva_tasa`

type ResultadoBusqueda = { data: any[] | null; error: unknown }
const RESULTADO_VACIO: PromiseLike<ResultadoBusqueda> = Promise.resolve({ data: [], error: null })

// GET /api/inventario/search?q=term&limit=10
// Server-side search for inventory items (used by sale form)
// Returns minimal payload: id, codigo, nombre, stock, precioVenta
// If VENDEDOR (or ADMIN with sucursal cookie): filters to items with stock in that
// sucursal's principal deposito. ADMIN "ver todas" returns aggregate stock (original behavior).
// scope=venta (POS-only opt-in): ignores the "ver todas" selector and always scopes stock
// to the sucursal/deposito the sale will actually draw from (same resolution as the ventas
// write path), so what POS shows always matches what a sale can decrement. The resolved
// sucursal id is echoed back via the X-Venta-Sucursal-Id response header so the POS UI can show
// a "selling from" indicator without a second round trip; ventaInfo=true additionally resolves
// its name into X-Venta-Sucursal-Nombre (an extra query — only the POS mount fetch asks for it).
// That name is only emitted when the indicator is actually meaningful (resolverIndicadorVenta):
// an empty header means "do not show the indicator", which is a server-side decision because the
// browser can read neither the httpOnly sucursal cookie nor the org's sucursal count.
export async function GET(request: Request) {
  try {
    const { error, organizationId, role, session } = await requireAuth()
    if (error) return error

    // Purchase cost (precioCompra) follows the same rule as the rest of the
    // inventario endpoints: hasInventarioAccess (ADMIN always, VENDEDOR only
    // if the org opted in via vendedores_administran_inventario, TECNICO never).
    //
    // Resolved lazily: this route runs once per keystroke of the POS product
    // search, and the flag lives behind an uncached SELECT. It is awaited only
    // where the cost is written into the response, so a search that returns
    // nothing — or bails out before querying — costs no extra round trip.
    const canViewCost = lazyInventarioAccess(role, organizationId!)

    const { searchParams } = new URL(request.url)
    const q = searchParams.get("q") || ""
    const grupoId = searchParams.get("grupoId")?.trim() || ""
    const limit = Math.min(parseInt(searchParams.get("limit") || "10"), grupoId ? LIMITE_GRUPO : LIMITE_BUSQUEDA)
    const includeZeroStock = searchParams.get("includeZeroStock") === "true"
    const scopeVenta = searchParams.get("scope") === "venta"
    // Resolving the sucursal NAME costs an extra query, and only the POS mount
    // fetch consumes the X-Venta-Sucursal-Nombre header — the debounced
    // per-keystroke search does not. Opt in instead of paying it every time.
    const ventaInfo = searchParams.get("ventaInfo") === "true"

    // Resolve sucursal scope. Under scope=venta, ignore the reader's "ver
    // todas" cookie state entirely and resolve the concrete sale target
    // instead — this is what makes POS reads agree with the ventas write path.
    const cookieSucursalId = await getCookieSucursalId()
    const userSucursalId = session?.user?.sucursalId ?? null

    let sucursalId: string | null
    let verTodas: boolean
    let depositoIdPrefetched: string | null = null
    let ventaSucursalId: string | null = null
    let ventaSucursalNombre: string | null = null
    let avisoAlcanceOrg = false

    if (scopeVenta) {
      // Cached: this route is the debounced per-keystroke search (see
      // lib/sucursal.ts for why the read path caches and the write path does not).
      const destino = await resolverDestinoVentaCacheado({
        role,
        organizationId: organizationId!,
        userSucursalId,
        cookieSucursalId,
      })
      const lectura = derivarLecturaVenta(destino)
      ventaSucursalId = lectura.ventaSucursalId
      sucursalId = lectura.sucursalId
      depositoIdPrefetched = lectura.depositoId
      verTodas = lectura.verTodas
      // Gratis (puro): el header sale en toda respuesta scope=venta, no solo
      // en la que pide ventaInfo.
      avisoAlcanceOrg = derivarAvisoAlcanceOrg({ role, cookieSucursalId, lectura })
      if (ventaInfo) {
        // The name doubles as the "should this indicator exist at all" signal:
        // the client cannot read the httpOnly cookie or count sucursales, so
        // the whole gate lives in resolverIndicadorVenta (see lib/sucursal.ts).
        ventaSucursalNombre = await resolverIndicadorVentaCacheado({
          role,
          organizationId: organizationId!,
          cookieSucursalId,
          ventaSucursalId: lectura.ventaSucursalId,
        })
      }
    } else {
      const resolved = resolveSucursalLectura({ role, userSucursalId, cookieSucursalId })
      sucursalId = resolved.sucursalId
      verTodas = resolved.verTodas
    }

    const withVentaHeaders = (res: NextResponse) => {
      if (scopeVenta) {
        res.headers.set("X-Venta-Sucursal-Id", ventaSucursalId ?? "")
        res.headers.set(
          "X-Venta-Sucursal-Nombre",
          ventaSucursalNombre ? encodeURIComponent(ventaSucursalNombre) : ""
        )
        // "org" => la lectura (y la venta) abarcan toda la organización pese a
        // haber una sucursal concreta elegida en el selector. El POS lo dice en
        // pantalla porque nada más ahí puede explicarlo: el nombre viene vacío
        // justamente porque no hay una sola sucursal que nombrar sin mentir
        // (ver derivarAvisoAlcanceOrg en lib/sucursal.ts).
        res.headers.set("X-Venta-Alcance", avisoAlcanceOrg ? "org" : "")
      }
      return res
    }

    // Sanitize query terms for ILIKE filter
    const terms = q
      .trim()
      .split(/\s+/)
      .map((t) => t.replace(/[%_,()*\\]/g, "").trim())
      .filter(Boolean)
      .slice(0, 6)

    // Variant columns (migration 355) ride in their OWN select step per branch. While the
    // migration is not applied the database answers with a missing-column error and the search
    // falls back to today's exact select. A `grupoId` request returns the members of one group
    // (the POS variants sheet); without the migration no group exists, so it answers empty
    // instead of filtering a column the plain select does not have.
    // Only the variants sheet (a grupoId page) borrows a sibling's photo for a row without one. It is
    // computed on the server, organization-wide, because the rows of this answer are scoped to one
    // deposito and a sibling with no stock record there still lends its photo. A typed search and
    // the barcode lookup never ask for it.
    const conFotoDeRespaldo = <T extends { id: string }>(filas: T[]): Promise<T[]> =>
      grupoId ? (adjuntarFotoDeRespaldo(organizationId!, filas as any[]) as Promise<T[]>) : Promise.resolve(filas)

    const esGrupoSinMigracion = (select: string) => grupoId !== "" && !select.includes("grupo_id")

    if (verTodas || !sucursalId) {
      // ADMIN "ver todas": aggregate stock, original behavior
      const buscar = selectConFallback(
        (select: string): PromiseLike<ResultadoBusqueda> => {
          if (esGrupoSinMigracion(select)) return RESULTADO_VACIO
          let query = supabaseAdmin
            .from("inventario")
            .select(select)
            .eq("organization_id", organizationId!)
            .is("deleted_at", null)

          if (grupoId) query = query.eq("grupo_id", grupoId)

          if (!includeZeroStock) {
            query = query.gt("stock", 0)
          }

          query = query.order("nombre", { ascending: true }).limit(limit)

          for (const term of terms) {
            query = query.or(`nombre.ilike.%${term}%,codigo.ilike.%${term}%,barcode.ilike.%${term}%`)
          }
          return query as unknown as PromiseLike<ResultadoBusqueda>
        },
        [SELECT_VERTODAS_CON_IVA, SELECT_VERTODAS_CON_GRUPO, SELECT_VERTODAS]
      )

      const { data: items, error: dbError } = await buscar()
      if (dbError) throw dbError

      const rows = (items || []) as any[]
      const puedeVerCosto = rows.length > 0 ? await canViewCost() : false

      const formatted = rows.map((item) => ({
        id: item.id,
        codigo: item.codigo,
        nombre: item.nombre,
        stock: item.stock,
        stockReservado: item.stock_reservado ?? 0,
        precioVenta: item.precio_venta,
        precioCompra: puedeVerCosto ? (item.precio_compra ?? 0) : null,
        trackeaSeries: item.trackea_series ?? false,
        diasGarantiaDefault: (item as any).dias_garantia_default ?? null,
        moneda: item.moneda ?? null,
        ...("iva_tasa" in item ? { ivaTasa: item.iva_tasa != null ? Number(item.iva_tasa) : null } : {}),
        ...camposDeVarianteParaPos(item),
      }))

      return withVentaHeaders(NextResponse.json(await conFotoDeRespaldo(formatted)))
    }

    // Sucursal-scoped: resolve the principal deposito of this sucursal
    // (already resolved above under scope=venta — avoid a duplicate query).
    const depId = scopeVenta ? depositoIdPrefetched : await getDepositoDeSucursal(organizationId!, sucursalId)

    if (!depId) {
      // No principal deposito configured for this sucursal — return empty
      return withVentaHeaders(NextResponse.json([]))
    }

    // Query inventario joined with inventario_depositos for this specific deposito.
    // Use !inner to ensure only items that have a row in inventario_depositos for depId.
    // PostgREST column filter on embedded resource: eq("inventario_depositos.deposito_id", depId)
    const buscarEnDeposito = selectConFallback(
      (select: string): PromiseLike<ResultadoBusqueda> => {
        if (esGrupoSinMigracion(select)) return RESULTADO_VACIO
        let query = supabaseAdmin
          .from("inventario")
          .select(select)
          .eq("organization_id", organizationId!)
          .is("deleted_at", null)
          .eq("inventario_depositos.deposito_id", depId)

        if (grupoId) query = query.eq("grupo_id", grupoId)

        if (!includeZeroStock) {
          query = query.gt("inventario_depositos.stock", 0)
        }

        query = query.order("nombre", { ascending: true }).limit(limit)

        for (const term of terms) {
          query = query.or(`nombre.ilike.%${term}%,codigo.ilike.%${term}%,barcode.ilike.%${term}%`)
        }
        return query as unknown as PromiseLike<ResultadoBusqueda>
      },
      [SELECT_DEPOSITO_CON_IVA, SELECT_DEPOSITO_CON_GRUPO, SELECT_DEPOSITO]
    )

    const { data: items, error: dbError } = await buscarEnDeposito()
    if (dbError) throw dbError

    const rows = (items || []) as any[]
    const puedeVerCosto = rows.length > 0 ? await canViewCost() : false

    const formatted = rows.map((item: any) => {
      // inventario_depositos is an array when using !inner embed; take first row
      const depRow = Array.isArray(item.inventario_depositos)
        ? item.inventario_depositos[0]
        : item.inventario_depositos
      const stock = depRow?.stock ?? 0
      const stockReservado = depRow?.stock_reservado ?? 0
      return {
        id: item.id,
        codigo: item.codigo,
        nombre: item.nombre,
        stock,
        stockReservado,
        precioVenta: item.precio_venta,
        precioCompra: puedeVerCosto ? (item.precio_compra ?? 0) : null,
        trackeaSeries: item.trackea_series ?? false,
        diasGarantiaDefault: item.dias_garantia_default ?? null,
        moneda: item.moneda ?? null,
        ...("iva_tasa" in item ? { ivaTasa: item.iva_tasa != null ? Number(item.iva_tasa) : null } : {}),
        ...camposDeVarianteParaPos(item),
      }
    })

    return withVentaHeaders(NextResponse.json(await conFotoDeRespaldo(formatted)))
  } catch (error) {
    console.error("Error searching inventario:", error)
    return NextResponse.json(
      { error: "Error al buscar items de inventario" },
      { status: 500 }
    )
  }
}

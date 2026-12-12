import { NextResponse } from "next/server"
import { requireAuth, hasInventarioAccess, resolveVendedoresHabilitados } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { traerTodas } from "@/lib/supabase-paginar"
import { resolverContextoValuacion, valuarLocal, contarExcluidos } from "@/lib/currency/valuacion.server"

// GET /api/inventario/summary?proveedorId=...&categoria=...&tipoDispositivo=...&bajoStock=true
// Agrega totales del inventario (solo activos, no archivados) para los filtros
// aplicados. Ideal para mostrar métricas por proveedor en la vista de inventario.
export async function GET(request: Request) {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const categorias = searchParams.getAll("categoria").filter(Boolean)
    const tipoDispositivo = searchParams.get("tipoDispositivo") || ""
    const proveedorId = searchParams.get("proveedorId") || ""
    const bajoStock = searchParams.get("bajoStock") === "true"

    // Umbral por defecto para bajo stock: filtra (bajoStock=true) y cuenta.
    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("umbral_stock_bajo")
      .eq("id", organizationId!)
      .single()
    const globalThreshold = org?.umbral_stock_bajo ?? 5

    const armar = () => {
      let query = supabaseAdmin
        .from("inventario")
        .select("stock, precio_compra, precio_venta, stock_minimo, moneda")
        .eq("organization_id", organizationId!)
        .is("deleted_at", null)
        .order("id")

      if (categorias.length === 1) query = query.eq("categoria", categorias[0])
      else if (categorias.length > 1) query = query.in("categoria", categorias)
      if (tipoDispositivo) query = query.eq("tipo_dispositivo", tipoDispositivo)

      if (proveedorId) {
        if (proveedorId === "none") {
          query = query.is("proveedor_id", null)
        } else {
          query = query.eq("proveedor_id", proveedorId)
        }
      }

      // Mínimo de cada ítem, o el umbral general (campo calculado, migración 441).
      if (bajoStock) query = query.eq("bajo_stock", true)
      return query
    }

    // Límite defensivo por si la organización tiene miles de items. 10k cubre
    // casos reales; si se supera, avisamos en un flag para el cliente.
    // Se lee paginado: `.limit(10000)` a secas devolvía 1000 filas como mucho,
    // así que los totales salían cortados y `truncated` nunca se encendía.
    const LIMIT = 10000
    const { data: rows, error: dbError } = await traerTodas<any>(armar, { maximo: LIMIT })
    if (dbError) throw dbError

    const totalArticulos = rows.length
    let totalStock = 0
    let itemsBajoStock = 0
    let itemsSinStock = 0

    for (const r of rows) {
      const stock = Number(r.stock) || 0
      totalStock += stock
      if (stock === 0) itemsSinStock++
      else if (stock <= (r.stock_minimo ?? globalThreshold)) itemsBajoStock++
    }

    // Montos en la moneda de cada ítem, sumados en local.
    const ctx = await resolverContextoValuacion(organizationId!, rows)
    const vCosto = valuarLocal(rows, (r) => (Number(r.stock) || 0) * (Number(r.precio_compra) || 0), ctx)
    const vVenta = valuarLocal(rows, (r) => (Number(r.stock) || 0) * (Number(r.precio_venta) || 0), ctx)
    const valorCosto = vCosto.total
    const valorVenta = vVenta.total

    // valorCosto sale de precio_compra y margenEstimado es valorVenta -
    // valorCosto: dejar el margen expuesto devuelve el costo por resta, así que
    // los dos van detrás del mismo permiso.
    const vendedoresHabilitados = role === "VENDEDOR"
      ? await resolveVendedoresHabilitados(organizationId!)
      : false
    const canViewCost = hasInventarioAccess(role, vendedoresHabilitados)

    return NextResponse.json({
      totalArticulos,
      totalStock,
      valorCosto: canViewCost ? Math.round(valorCosto * 100) / 100 : null,
      valorVenta: Math.round(valorVenta * 100) / 100,
      margenEstimado: canViewCost ? Math.round((valorVenta - valorCosto) * 100) / 100 : null,
      itemsBajoStock,
      itemsSinStock,
      truncated: rows.length >= LIMIT,
      aproximado: vCosto.aproximado || vVenta.aproximado,
      excluidosSinCotizacion: contarExcluidos(rows, ctx),
    }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Error en summary inventario:", error)
    return NextResponse.json(
      { error: "Error al calcular resumen" },
      { status: 500 }
    )
  }
}

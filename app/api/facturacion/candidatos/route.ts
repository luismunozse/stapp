import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura } from "@/lib/sucursal"
import { remitoActivo } from "@/lib/facturacion/remito-activo"

// Cuántos candidatos se devuelven por lista, y de a cuántas filas se recorre.
const MAX_CANDIDATOS = 200
const PAGINA = 500
// Techo de filas recorridas por lista, para no leer un historial entero.
const MAX_FILAS_RECORRIDAS = 10000

/**
 * Las primeras MAX_CANDIDATOS filas que pasan `esCandidato`, recorriendo la
 * consulta de a páginas. Antes se cortaba en 200 filas y recién después se
 * sacaban las que ya tenían remito: con las 200 más nuevas ya facturadas, la
 * lista salía vacía aunque hubiera órdenes viejas sin remito.
 *
 * `armar` crea la consulta desde cero (con orden estable) en cada página.
 */
async function primerosCandidatos(armar: () => any, esCandidato: (fila: any) => boolean): Promise<any[]> {
  const candidatos: any[] = []
  for (let desde = 0; desde < MAX_FILAS_RECORRIDAS; desde += PAGINA) {
    const { data, error } = await armar().range(desde, desde + PAGINA - 1)
    if (error) throw error
    const lote: any[] = data || []
    for (const fila of lote) {
      if (!esCandidato(fila)) continue
      candidatos.push(fila)
      if (candidatos.length >= MAX_CANDIDATOS) return candidatos
    }
    if (lote.length < PAGINA) break
  }
  return candidatos
}

export async function GET(request: Request) {
  try {
    const { error, organizationId, session, role } = await requireAdmin()
    if (error) return error

    const filtro = await sucursalParaLectura({
      role,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    const sid = filtro.verTodas ? null : filtro.sucursalId

    const armarOrdenes = () => {
      let ordenesQuery = supabaseAdmin
        .from("ordenes_servicio")
        .select("id, numero_orden, codigo_orden, dispositivo, clientes (nombre), facturas (id, estado_pago)")
        .eq("organization_id", organizationId!)
        .in("estado", ["REPARADO", "ENTREGADO"])
      if (sid) ordenesQuery = ordenesQuery.eq("sucursal_id", sid)
      return ordenesQuery.order("fecha_ingreso", { ascending: false }).order("id")
    }

    const armarVentas = () => {
      let ventasQuery = supabaseAdmin
        .from("ventas")
        .select("id, numero_venta, cliente_nombre, total, facturas (id, estado_pago)")
        .eq("organization_id", organizationId!)
        .eq("estado", "COMPLETADA")
      if (sid) ventasQuery = ventasQuery.eq("sucursal_id", sid)
      return ventasQuery.order("created_at", { ascending: false }).order("id")
    }

    // El filtro "sin remito" va antes del tope de 200, no después.
    const ordenes = await primerosCandidatos(
      armarOrdenes,
      // Sin remito vigente: un remito anulado no cuenta (migracion 418).
      (o) => !remitoActivo(o.facturas)
    )
    const ventas = await primerosCandidatos(
      armarVentas,
      // Igual para ventas desde la migracion 432.
      (v) => !remitoActivo(v.facturas)
    )

    return NextResponse.json(
      {
        ordenes: ordenes
          .map((o: any) => ({
            id: o.id,
            numeroOrden: o.numero_orden,
            codigoOrden: o.codigo_orden,
            dispositivo: o.dispositivo,
            clienteNombre: o.clientes?.nombre || "Sin cliente",
          })),
        ventas: ventas
          .map((v: any) => ({
            id: v.id,
            numeroVenta: v.numero_venta,
            clienteNombre: v.cliente_nombre,
            total: parseFloat(v.total),
          })),
      },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    )
  } catch (error) {
    console.error("Error fetching facturacion candidatos:", error)
    return NextResponse.json({ error: "Error al obtener candidatos" }, { status: 500 })
  }
}

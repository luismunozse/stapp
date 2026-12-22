import { NextResponse } from "next/server"
import { requireAuth, hasInventarioAccess, resolveVendedoresHabilitados } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { formatInventario } from "@/lib/db-utils"
import {
  getCookieSucursalId,
  resolveSucursalLectura,
  getDepositoDeSucursal,
  resolverDestinoVenta,
  derivarLecturaVenta,
} from "@/lib/sucursal"

// The name of a variant's group, or null. Best-effort: a scan must never fail because of it.
async function nombreDelGrupo(organizationId: string, grupoId: string): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("inventario_grupos")
      .select("nombre")
      .eq("id", grupoId)
      .eq("organization_id", organizationId)
      .maybeSingle()
    if (error) throw error
    return data?.nombre ?? null
  } catch (e) {
    console.warn("No se pudo leer el nombre del grupo de variantes:", e)
    return null
  }
}

// GET /api/inventario/barcode?code=123456
// Search inventory by barcode
// If VENDEDOR (or ADMIN with sucursal cookie): returns stock from that sucursal's
// principal deposito. If 0 there, stock=0 is returned so the POS rejects it.
// ADMIN "ver todas" returns the aggregate stock field as before.
// scope=venta (POS-only opt-in): ignores "ver todas" and always scopes stock to the
// sucursal/deposito the sale will actually draw from (same resolution as the ventas
// write path) — see app/api/inventario/search/route.ts for the full rationale.
export async function GET(request: Request) {
  try {
    const { error, organizationId, role, session } = await requireAuth()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const rawCode = searchParams.get("code")
    const code = (rawCode ?? "").trim()
    const scopeVenta = searchParams.get("scope") === "venta"

    if (!code) {
      return NextResponse.json({ error: "Código requerido" }, { status: 400 })
    }

    // Resolve sucursal scope for stock reporting
    const cookieSucursalId = await getCookieSucursalId()
    const userSucursalId = session?.user?.sucursalId ?? null

    let sucursalId: string | null
    let verTodas: boolean
    let depositoIdPrefetched: string | null = null

    if (scopeVenta) {
      // Sin cache, igual que check-stock: un escaneo corre una vez por escaneo,
      // no por tecla, así que el cache no le ahorra nada y sí le puede mentir.
      // Durante los 30s posteriores a un cambio de depósito principal, una
      // entrada vencida haría que el escaneo agregue el ítem con el stock del
      // depósito viejo mientras la revalidación previa al cobro y
      // crear_venta_atomica ya usan el nuevo — el P0010 que scope=venta existe
      // para adelantar. El cache es para el buscador (una consulta por tecla).
      const destino = await resolverDestinoVenta({
        role,
        organizationId: organizationId!,
        userSucursalId,
      })
      const lectura = derivarLecturaVenta(destino)
      sucursalId = lectura.sucursalId
      depositoIdPrefetched = lectura.depositoId
      verTodas = lectura.verTodas
    } else {
      const resolved = resolveSucursalLectura({ role, userSucursalId, cookieSucursalId })
      sucursalId = resolved.sucursalId
      verTodas = resolved.verTodas
    }

    // Search by barcode first, fallback to codigo (products may store EAN in either field).
    // Usamos ILIKE para match case-insensitive: códigos Code 128 alfanuméricos
    // cargados manualmente pueden quedar en distinta caja que el escaneo.
    // Escapamos los wildcards (% _) para que ILIKE haga match exacto.
    // Usamos limit(1) en vez de maybeSingle() porque pueden existir filas con
    // diferente caja (ABC vs abc); priorizamos un resultado consistente sobre
    // un error 500 cuando hay duplicados.
    const escapedCode = code.replace(/[%_\\]/g, "\\$&")
    let item = null
    let matchedByCodigo = false
    const { data: barcodeMatches, error: barcodeErr } = await supabaseAdmin
      .from("inventario")
      .select("*, proveedores:proveedor_id(id, nombre)")
      .eq("organization_id", organizationId!)
      .ilike("barcode", escapedCode)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1)
    if (barcodeErr) throw barcodeErr
    item = barcodeMatches?.[0] ?? null

    if (!item) {
      const { data: codigoMatches, error: codigoErr } = await supabaseAdmin
        .from("inventario")
        .select("*, proveedores:proveedor_id(id, nombre)")
        .eq("organization_id", organizationId!)
        .ilike("codigo", escapedCode)
        .is("deleted_at", null)
        .order("created_at", { ascending: true })
        .limit(1)
      if (codigoErr) throw codigoErr
      item = codigoMatches?.[0] ?? null
      if (item) matchedByCodigo = true
    }

    if (!item) {
      return NextResponse.json({ found: false, code })
    }

    // Format the item using the standard formatter (includes aggregate stock).
    // item is guaranteed non-null at this point (guarded above).
    //
    // Purchase cost (precioCompra) follows hasInventarioAccess, like the rest of
    // the inventario read endpoints: this route guards with plain requireAuth(),
    // so a TECNICO reaches it. Dropping the cost for everyone is NOT an option:
    // the inventory list scanner feeds this exact object into the edit dialog
    // and the form PUTs it back, so a null cost for an ADMIN would be persisted
    // as 0. The role lookup only costs a round-trip for VENDEDOR.
    const vendedoresHabilitados = role === "VENDEDOR"
      ? await resolveVendedoresHabilitados(organizationId!)
      : false
    const canViewCost = hasInventarioAccess(role, vendedoresHabilitados)
    const formattedItem = formatInventario(item, canViewCost)!

    // If scoped to a sucursal, override stock with the per-deposito value
    if (!verTodas && sucursalId) {
      const depId = scopeVenta ? depositoIdPrefetched : await getDepositoDeSucursal(organizationId!, sucursalId)
      if (depId) {
        const { data: depRow } = await supabaseAdmin
          .from("inventario_depositos")
          .select("stock, stock_reservado")
          .eq("inventario_id", item.id)
          .eq("deposito_id", depId)
          .maybeSingle()
        formattedItem.stock = depRow?.stock ?? 0
        formattedItem.stockReservado = depRow?.stock_reservado ?? 0
      } else {
        // No principal deposito for this sucursal — treat as 0 stock
        formattedItem.stock = 0
        formattedItem.stockReservado = 0
      }
    }

    // The row is read with select("*"), so formatInventario already carries grupoId / atributos /
    // etiqueta when migration 355 is applied. The group name needs one best-effort lookup, and
    // only for a variant; an item read without the migration gets no variant key at all.
    const itemConGrupo =
      "grupo_id" in item
        ? { ...formattedItem, grupoNombre: item.grupo_id ? await nombreDelGrupo(organizationId!, item.grupo_id) : null }
        : formattedItem
    // Tasa de IVA del producto (migración 451): select("*") la trae si la columna existe;
    // sin la migración queda null (= la del negocio). Solo para el POS (scope=venta): el escáner del inventario manda este objeto de vuelta al
    // formulario de edición, que no necesita la tasa.
    const itemRespuesta = scopeVenta
      ? { ...itemConGrupo, ivaTasa: item.iva_tasa != null ? Number(item.iva_tasa) : null }
      : itemConGrupo

    return NextResponse.json({
      found: true,
      code,
      matchedByCodigo,
      item: itemRespuesta,
    })
  } catch (error) {
    console.error("Error searching by barcode:", error)
    return NextResponse.json({ error: "Error al buscar por código de barras" }, { status: 500 })
  }
}

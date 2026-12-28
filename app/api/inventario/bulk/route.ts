import { NextResponse } from "next/server"
import { requireInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { createAuditLogger } from "@/lib/audit"
import { fetchAllRowsIn, IN_CHUNK_SIZE } from "@/lib/fetch-all-rows"
import { validarTasaIvaProducto } from "@/lib/inventario-iva"
import { z } from "zod"
import { MAX_IDS_ACCION_MASIVA } from "@/lib/inventario-bulk"

const bulkSchema = z.object({
  // Los ids del inventario son cuids (TEXT), no uuids — validamos solo que no sean vacíos.
  // El tope evita que el chequeo de pertenencia (y las lecturas de la acción)
  // se corten en las 1000 filas de PostgREST.
  ids: z
    .array(z.string().min(1))
    .min(1, "Se requiere al menos un item")
    .max(
      MAX_IDS_ACCION_MASIVA,
      `No se pueden procesar más de ${MAX_IDS_ACCION_MASIVA} items por vez. Seleccioná menos items y repetí la acción.`
    ),
  action: z.enum(["archive", "set_category", "price_adjust", "set_proveedor", "set_stock_minimo", "set_iva", "delete"]),
  payload: z
    .object({
      categoria: z.string().optional(),
      // price_adjust: porcentaje (-99..1000) y campo a ajustar
      percent: z.number().min(-99).max(1000).optional(),
      target: z.enum(["precioVenta", "precioCompra"]).optional(),
      // set_proveedor: id del proveedor o null para quitar
      proveedorId: z.string().min(1).nullable().optional(),
      // set_stock_minimo: mínimo propio, o null para volver al umbral general
      stockMinimo: z.number().int().min(0).max(100000).nullable().optional(),
      // set_iva: tasa propia, o null para volver a la del negocio
      ivaTasa: z.number().nullable().optional(),
    })
    .optional(),
})

type Articulo = { id: string; codigo: string | null; nombre: string | null }
type Referencia = { inventario_id: string }

/**
 * Aplica `cambios` a los artículos activos indicados y devuelve cuántos tocó. De a tramos:
 * con más de unos 400 ids la dirección de la consulta es demasiado larga y se rechaza entera.
 */
async function actualizarPorTramos(
  organizationId: string,
  ids: string[],
  cambios: Record<string, unknown>
): Promise<number> {
  let tocados = 0
  for (let i = 0; i < ids.length; i += IN_CHUNK_SIZE) {
    const { data, error } = await supabaseAdmin
      .from("inventario")
      .update(cambios)
      .in("id", ids.slice(i, i + IN_CHUNK_SIZE))
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .select("id")
    if (error) throw error
    tocados += data?.length ?? 0
  }
  return tocados
}

export async function PATCH(request: Request) {
  try {
    const { error, organizationId, userId, role } = await requireInventarioAccess()
    if (error) return error

    const body = await request.json()
    const { ids, action, payload } = bulkSchema.parse(body)

    // El borrado físico es irreversible (se lleva movimientos e historial de
    // precios por cascada): solo ADMIN. Archivar sigue abierto.
    if (action === "delete" && role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo un administrador puede eliminar artículos. Podés archivarlos." },
        { status: 403 }
      )
    }

    // Asegurar que TODOS los ids pertenecen a la organización del usuario.
    // Sin esto, un admin podría afectar items de otra org pasando ids ajenos.
    const owned = await fetchAllRowsIn("inventario", "id", "id", ids, (q) =>
      q.eq("organization_id", organizationId!)
    )
    if (owned.length !== ids.length) {
      return NextResponse.json(
        { error: "Algunos items no existen o no pertenecen a tu organización" },
        { status: 403 }
      )
    }

    let updatedCount = 0
    let blocked: Articulo[] = []

    if (action === "archive") {
      updatedCount = await actualizarPorTramos(organizationId!, ids, {
        deleted_at: new Date().toISOString(),
        deleted_by: userId,
      })
    } else if (action === "set_category") {
      const categoria = payload?.categoria
      if (!categoria || !categoria.trim()) {
        return NextResponse.json(
          { error: "Categoría requerida" },
          { status: 400 }
        )
      }
      updatedCount = await actualizarPorTramos(organizationId!, ids, {
        categoria,
        updated_at: new Date().toISOString(),
      })
    } else if (action === "price_adjust") {
      const percent = payload?.percent
      const target = payload?.target ?? "precioVenta"
      if (percent == null || percent === 0) {
        return NextResponse.json(
          { error: "Porcentaje requerido y distinto de cero" },
          { status: 400 }
        )
      }
      // RPC con expresión SQL atómica: evita race entre read y write
      // (otra escritura concurrente entre fetch y update ya no se pisa).
      const column = target === "precioCompra" ? "precio_compra" : "precio_venta"
      const factor = 1 + percent / 100
      const { data, error: rpcErr } = await supabaseAdmin.rpc("bulk_price_adjust", {
        p_organization_id: organizationId!,
        p_ids: ids,
        p_column: column,
        p_factor: factor,
      })
      if (rpcErr) {
        if (rpcErr.code === "22023") {
          return NextResponse.json({ error: rpcErr.message }, { status: 400 })
        }
        throw rpcErr
      }
      updatedCount = (data as { updated: number })?.updated ?? 0
    } else if (action === "set_proveedor") {
      // proveedorId === null → quitar proveedor. String → setearlo.
      const proveedorId = payload?.proveedorId ?? null

      if (proveedorId) {
        // Validar que el proveedor pertenezca a la organización.
        const { data: prov, error: provErr } = await supabaseAdmin
          .from("proveedores")
          .select("id")
          .eq("id", proveedorId)
          .eq("organization_id", organizationId!)
          .maybeSingle()
        if (provErr) throw provErr
        if (!prov) {
          return NextResponse.json(
            { error: "Proveedor inválido" },
            { status: 400 }
          )
        }
      }

      updatedCount = await actualizarPorTramos(organizationId!, ids, {
        proveedor_id: proveedorId,
        updated_at: new Date().toISOString(),
      })
    } else if (action === "set_stock_minimo") {
      if (payload?.stockMinimo === undefined) {
        return NextResponse.json({ error: "Stock mínimo requerido" }, { status: 400 })
      }
      updatedCount = await actualizarPorTramos(organizationId!, ids, {
        stock_minimo: payload.stockMinimo,
        updated_at: new Date().toISOString(),
      })
    } else if (action === "set_iva") {
      if (payload?.ivaTasa === undefined) {
        return NextResponse.json({ error: "Tasa de IVA requerida" }, { status: 400 })
      }
      const errorIva = await validarTasaIvaProducto(organizationId!, payload.ivaTasa)
      if (errorIva) return NextResponse.json({ error: errorIva }, { status: 400 })
      updatedCount = await actualizarPorTramos(organizationId!, ids, {
        iva_tasa: payload.ivaTasa,
        updated_at: new Date().toISOString(),
      })
    } else if (action === "delete") {
      // Hard-delete bulk: bloquear ids con FK RESTRICT (mismo set que single delete).
      // items_venta / items_cotizacion son SET NULL, movimientos / historial son CASCADE.
      const [repuestos, devoluciones, ordenesCompra] = await Promise.all([
        fetchAllRowsIn<Referencia>("repuestos_orden", "inventario_id", "inventario_id", ids),
        fetchAllRowsIn<Referencia>("items_devolucion", "inventario_id", "inventario_id", ids),
        fetchAllRowsIn<Referencia>("items_orden_compra", "inventario_id", "inventario_id", ids),
      ])

      const blockedSet = new Set(
        [...repuestos, ...devoluciones, ...ordenesCompra].map((r) => r.inventario_id)
      )

      const safeIds = ids.filter((id) => !blockedSet.has(id))
      const blockedIds = ids.filter((id) => blockedSet.has(id))

      if (blockedIds.length > 0) {
        blocked = await fetchAllRowsIn<Articulo>("inventario", "id, codigo, nombre", "id", blockedIds, (q) =>
          q.eq("organization_id", organizationId!)
        )
      }

      if (safeIds.length > 0) {
        // Snapshot para audit antes de borrar
        const snapshots: Record<string, { codigo: string | null; nombre: string | null }> = {}
        if (userId) {
          const snapRows = await fetchAllRowsIn<Articulo>("inventario", "id, codigo, nombre", "id", safeIds, (q) =>
            q.eq("organization_id", organizationId!)
          )
          for (const row of snapRows) {
            snapshots[row.id] = { codigo: row.codigo, nombre: row.nombre }
          }
        }

        // Si un tramo falla se corta ahí: lo ya borrado queda auditado y se informa el error.
        const borrados: string[] = []
        let delError: unknown = null
        for (let i = 0; i < safeIds.length && !delError; i += IN_CHUNK_SIZE) {
          const tramo = safeIds.slice(i, i + IN_CHUNK_SIZE)
          const { error: tramoError } = await supabaseAdmin
            .from("inventario")
            .delete()
            .in("id", tramo)
            .eq("organization_id", organizationId!)
          if (tramoError) delError = tramoError
          else borrados.push(...tramo)
        }

        if (userId) {
          const logger = createAuditLogger(organizationId!, userId, request)
          for (const id of borrados) {
            const snap = snapshots[id]
            logger
              .delete("inventario", id, {
                codigo: snap?.codigo ?? null,
                nombre: snap?.nombre ?? null,
                accion: "ELIMINADO_MASIVO",
              })
              .catch(() => {})
          }
        }

        if (delError) {
          // Fallback defensivo: FK nueva apareció entre chequeo y delete.
          if ((delError as any).code === "23503") {
            return NextResponse.json(
              {
                error: "Algunos items adquirieron referencias nuevas. Reintentá o archivalos.",
                code: "HAS_REFERENCES",
                canArchive: true,
              },
              { status: 409 }
            )
          }
          throw delError
        }
        updatedCount = borrados.length
      }
    }

    return NextResponse.json({ updated: updatedCount, blocked })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error in bulk inventario action:", error)
    return NextResponse.json(
      { error: "Error al ejecutar acción masiva" },
      { status: 500 }
    )
  }
}

import { NextResponse } from "next/server"
import { revalidateTag } from "next/cache"
import { requireAuth, requireInventarioAccess, hasInventarioAccess, resolveVendedoresHabilitados } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { formatInventario } from "@/lib/db-utils"
import { createAuditLogger } from "@/lib/audit"
import { pickAudited, registrarActualizacion, registrarArchivado } from "@/lib/inventario-eventos"
import { sucursalParaEscritura, getDepositoDeSucursal } from "@/lib/sucursal"
import { esViolacionKitEnGrupo, MENSAJE_KIT_EN_GRUPO } from "@/lib/variantes"
import { validarMonedaEscritura } from "@/lib/currency/catalogo"
import { cargarConfigMoneda } from "@/lib/currency/tipo-cambio.server"
import { validarTasaIvaProducto } from "@/lib/inventario-iva"
import { cuantos } from "@/lib/ordenes/cuantos"
import { z } from "zod"

const inventarioSchema = z.object({
  codigo: z.string().min(1).optional(),
  nombre: z.string().min(1).optional(),
  descripcion: z.string().optional(),
  categoria: z.string().min(1).optional(),
  tipoDispositivo: z.string().min(1).optional(),
  stock: z.number().int().min(0).optional(),
  precioCompra: z.number().min(0).optional(),
  precioVenta: z.number().min(0).optional(),
  proveedor: z.string().optional(),
  // Nota: los ids del schema usan cuid, no uuid.
  proveedorId: z.string().min(1).nullable().optional(),
  stockMinimo: z.number().int().min(0).nullable().optional(),
  stockMaximo: z.number().int().min(0).nullable().optional(),
  puntoReorden: z.number().int().min(0).nullable().optional(),
  barcode: z.string().nullable().optional(),
  ubicacion: z.string().max(200).nullable().optional(),
  trackeaLotes: z.boolean().optional(),
  trackeaSeries: z.boolean().optional(),
  diasAlertaVencimiento: z.number().int().min(1).max(365).nullable().optional(),
  diasGarantiaDefault: z.number().int().min(0).nullable().optional(),
  // Legacy: accepted and ignored so a client from before the variant groups (a cached
  // PWA bundle) still saves. It is never written; groups are the only variants now.
  tieneVariantes: z.boolean().optional(),
  esKit: z.boolean().optional(),
  tipoKit: z.enum(["ENSAMBLADO", "VIRTUAL"]).nullable().optional(),
  // Any string passes the schema: validarMonedaEscritura owns the rule and its message.
  moneda: z.string().nullable().optional(),
  // undefined = no se toca; null = vuelve a "la del negocio". Se valida contra las tasas del país.
  ivaTasa: z.number().nullable().optional(),
})

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error

    const { id } = await params

    const { data: item, error: dbError } = await supabaseAdmin
      .from("inventario")
      .select("*, proveedores:proveedor_id(id, nombre)")
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .single()

    if (dbError || !item) {
      return NextResponse.json(
        { error: "Item no encontrado" },
        { status: 404 }
      )
    }

    const vendedoresHabilitados = role === "VENDEDOR"
      ? await resolveVendedoresHabilitados(organizationId!)
      : false
    const canViewCost = hasInventarioAccess(role, vendedoresHabilitados)
    return NextResponse.json(formatInventario(item, canViewCost))
  } catch (error) {
    console.error("Error fetching inventario:", error)
    return NextResponse.json(
      { error: "Error al obtener item" },
      { status: 500 }
    )
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, session, organizationId, userId, role } = await requireInventarioAccess()
    if (error) return error

    const { id } = await params
    const body = await request.json()
    const data = inventarioSchema.parse(body)

    // Verificar pertenencia y traer snapshot completo para diff de auditoría
    const { data: existingItem, error: fetchError } = await supabaseAdmin
      .from("inventario")
      .select("*")
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .single()

    if (fetchError || !existingItem) {
      return NextResponse.json(
        { error: "Item no encontrado" },
        { status: 404 }
      )
    }

    // DB check (migración 177): es_kit=true exige tipo_kit. Se evalúa sobre la fila
    // resultante (body + fila actual) para no rechazar un PUT que solo reenvía esKit.
    const esKitFinal = data.esKit !== undefined ? data.esKit : existingItem.es_kit
    const tipoKitFinal = data.tipoKit !== undefined ? data.tipoKit : existingItem.tipo_kit
    if (esKitFinal === true && !tipoKitFinal) {
      return NextResponse.json(
        { error: "Un kit necesita un tipo: ensamblado o virtual" },
        { status: 400 }
      )
    }

    // A variant can never be a kit (CHECK inventario_grupo_no_kit, migration 355). Said here, before
    // the stock adjustment below, so a rejected change does not leave a half-applied save. The
    // database CHECK stays the backstop for a group created after this read.
    if (esKitFinal === true && existingItem.grupo_id) {
      return NextResponse.json({ error: MENSAJE_KIT_EN_GRUPO }, { status: 400 })
    }

    // Currency of the price: undefined leaves the column alone; the config is read only when a
    // currency is asked for. The item's own currency is `actual` (already in the snapshot above).
    let monedaNueva: "USD" | "EUR" | null | undefined
    if (data.moneda !== undefined) {
      if (data.moneda === null) {
        monedaNueva = null
      } else {
        const { config } = await cargarConfigMoneda(organizationId!)
        const validacion = validarMonedaEscritura(data.moneda, existingItem.moneda ?? null, config)
        if (!validacion.ok) return NextResponse.json({ error: validacion.error }, { status: 400 })
        monedaNueva = validacion.moneda
      }
    }
    // Migration 409 copies a variant's currency to every sibling without converting their prices,
    // so a single variant never changes it: the group endpoint does, for the whole group.
    if (monedaNueva !== undefined && monedaNueva !== (existingItem.moneda ?? null) && existingItem.grupo_id) {
      return NextResponse.json({ error: "Cambiá la moneda desde el grupo de variantes" }, { status: 400 })
    }

    const errorIva = await validarTasaIvaProducto(organizationId!, data.ivaTasa)
    if (errorIva) return NextResponse.json({ error: errorIva }, { status: 400 })

    // Preparar datos para update
    const updateData: Record<string, any> = {}
    if (monedaNueva !== undefined) updateData.moneda = monedaNueva
    if (data.codigo !== undefined) updateData.codigo = data.codigo
    if (data.nombre !== undefined) updateData.nombre = data.nombre
    if (data.descripcion !== undefined) updateData.descripcion = data.descripcion
    if (data.categoria !== undefined) updateData.categoria = data.categoria
    if (data.tipoDispositivo !== undefined) {
      updateData.tipo_dispositivo = data.tipoDispositivo
    }
    // stock is intentionally excluded here — changes are routed through adjust_stock_atomic RPC below
    if (data.precioCompra !== undefined) updateData.precio_compra = data.precioCompra
    if (data.precioVenta !== undefined) updateData.precio_venta = data.precioVenta
    if (data.proveedor !== undefined) updateData.proveedor = data.proveedor
    if (data.proveedorId !== undefined) updateData.proveedor_id = data.proveedorId
    if (data.stockMinimo !== undefined) updateData.stock_minimo = data.stockMinimo
    if (data.stockMaximo !== undefined) updateData.stock_maximo = data.stockMaximo
    if (data.puntoReorden !== undefined) updateData.punto_reorden = data.puntoReorden
    if (data.barcode !== undefined) {
      const trimmed = (data.barcode ?? "").trim()
      updateData.barcode = trimmed.length > 0 ? trimmed : null
    }
    if (data.ubicacion !== undefined) {
      const trimmed = (data.ubicacion ?? "").trim()
      updateData.ubicacion = trimmed.length > 0 ? trimmed : null
    }
    if (data.trackeaLotes !== undefined) updateData.trackea_lotes = data.trackeaLotes
    if (data.trackeaSeries !== undefined) updateData.trackea_series = data.trackeaSeries
    if (data.diasAlertaVencimiento !== undefined) updateData.dias_alerta_vencimiento = data.diasAlertaVencimiento
    if (data.esKit !== undefined) updateData.es_kit = data.esKit
    if (data.tipoKit !== undefined) updateData.tipo_kit = data.tipoKit
    if (data.ivaTasa !== undefined) updateData.iva_tasa = data.ivaTasa
    if (data.diasGarantiaDefault !== undefined) {
      const v = data.diasGarantiaDefault
      updateData.dias_garantia_default =
        v != null && Number.isFinite(v) && v >= 0 ? v : null
    }

    // Conflicto de codigo conocido: se chequea ANTES de tocar el stock, asi un
    // codigo duplicado no deja el stock ajustado con una respuesta de error. El
    // catch de 23505 de abajo queda como red ante una carrera.
    if (data.codigo !== undefined && data.codigo !== existingItem.codigo) {
      const { data: duplicado } = await supabaseAdmin
        .from("inventario")
        .select("id")
        .eq("organization_id", organizationId!)
        .eq("codigo", data.codigo)
        .neq("id", id)
        .is("deleted_at", null)
        .maybeSingle()
      if (duplicado) {
        return NextResponse.json({ error: "Ya existe un item con ese código" }, { status: 400 })
      }
    }

    // El stock se ajusta ANTES de guardar los demas campos: si la RPC lo rechaza
    // (p. ej. el deposito de la sucursal no tiene unidades) o hay un conflicto
    // de validacion conocido, no queda un guardado parcial. Un error de base de
    // datos DESPUES de un ajuste exitoso todavia puede dejar el stock aplicado.
    let stockConfirmado: number | null = null
    if (data.stock !== undefined && data.stock !== existingItem.stock) {
      // Route the stock change through the atomic RPC so inventario_depositos
      // is kept in sync and the movement is logged under the correct deposit.
      const sucursalId = await sucursalParaEscritura({
        role: role ?? "ADMIN",
        organizationId: organizationId!,
        userSucursalId: session!.user.sucursalId ?? null,
      })
      const depositoId = sucursalId ? await getDepositoDeSucursal(organizationId!, sucursalId) : null

      const { data: adj, error: adjError } = await supabaseAdmin.rpc("adjust_stock_atomic", {
        p_inventario_id: id,
        p_organization_id: organizationId!,
        p_user_id: userId!,
        p_mode: "absolute",
        p_value: data.stock,
        p_motivo: "Ajuste manual desde edición de producto",
        p_tipo: "AJUSTE",
        p_referencia_tipo: "AJUSTE_MANUAL",
        p_deposito_id: depositoId,
      })

      if (adjError) {
        // Mismos errores de negocio que mapea /api/inventario/[id]/stock.
        if (adjError.code === "P0002") {
          return NextResponse.json({ error: "Item no encontrado" }, { status: 404 })
        }
        if (adjError.code === "P0010") {
          return NextResponse.json(
            {
              error: `No hay stock suficiente en el depósito de tu sucursal para dejar el total en ${data.stock}. El resto está en otros depósitos: transferilo primero.`,
            },
            { status: 400 }
          )
        }
        if (adjError.code === "P0011") {
          return NextResponse.json(
            { error: "La organización no tiene depósito principal configurado" },
            { status: 400 }
          )
        }
        if (adjError.code === "P0003") {
          return NextResponse.json({ error: "El stock no puede quedar negativo" }, { status: 400 })
        }
        console.error("Error applying stock adjustment via RPC:", { inventarioId: id, adjError })
        return NextResponse.json({ error: "Error al actualizar stock" }, { status: 500 })
      }

      stockConfirmado = (adj as any)?.stockPosterior ?? data.stock
    }

    let { data: item, error: updateError } = await supabaseAdmin
      .from("inventario")
      .update(updateData)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .select("*, proveedores:proveedor_id(id, nombre)")
      .single()

    // Deploy-safe: if migration 231 hasn't run yet, column doesn't exist — retry without it
    if (updateError && (updateError as any).code === "PGRST204") {
      delete updateData.dias_garantia_default
      const retry = await supabaseAdmin
        .from("inventario")
        .update(updateData)
        .eq("id", id)
        .eq("organization_id", organizationId!)
        .select("*, proveedores:proveedor_id(id, nombre)")
        .single()
      item = retry.data
      updateError = retry.error as any
    }

    if (updateError) {
      if (esViolacionKitEnGrupo(updateError)) {
        return NextResponse.json({ error: MENSAJE_KIT_EN_GRUPO }, { status: 400 })
      }
      // Codigo duplicado: error amigable en vez de 500.
      if ((updateError as any).code === "23505") {
        return NextResponse.json(
          { error: "Ya existe un item con ese código" },
          { status: 400 }
        )
      }
      throw updateError
    }

    // Audit log + webhook: si cambió algún campo no-stock relevante, registrar UPDATE.
    if (item) registrarActualizacion({ organizationId: organizationId!, userId, request }, existingItem, item)

    if (stockConfirmado !== null) {
      // El update de campos ya no escribe stock, asi que se parchea el item en
      // memoria para que la respuesta refleje el valor confirmado por la RPC.
      if (item) item.stock = stockConfirmado
      revalidateTag("catalogo", "max")
    }

    // PUT corre detrás de requireInventarioAccess(): el permiso de costo ya
    // está resuelto por el guard, así que el costo vuelve en la respuesta.
    return NextResponse.json(formatInventario(item, true))
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error updating inventario:", error)
    return NextResponse.json(
      { error: "Error al actualizar item" },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, userId, role } = await requireInventarioAccess()
    if (error) return error

    const { id } = await params
    const url = new URL(request.url)
    const archive = url.searchParams.get("archive") === "true"

    // El borrado físico es irreversible: solo ADMIN. Archivar sigue abierto.
    if (!archive && role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo un administrador puede eliminar artículos. Podés archivarlos." },
        { status: 403 }
      )
    }

    // Verificar pertenencia + snapshot completo para audit log
    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("inventario")
      .select("*")
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .maybeSingle()

    if (fetchError || !existing) {
      return NextResponse.json({ error: "Item no encontrado" }, { status: 404 })
    }

    // Modo archivar: soft-delete (conserva historial)
    if (archive) {
      if (existing.deleted_at) {
        return NextResponse.json({ success: true, archived: true })
      }
      const { error: updateError } = await supabaseAdmin
        .from("inventario")
        .update({ deleted_at: new Date().toISOString(), deleted_by: userId })
        .eq("id", id)
      if (updateError) throw updateError
      // Audit log + webhook outbound: inventario.archived (soft-delete)
      registrarArchivado({ organizationId: organizationId!, userId, request }, existing)
      return NextResponse.json({ success: true, archived: true })
    }

    // Modo hard-delete: primero chequear referencias bloqueantes (FK RESTRICT).
    // items_venta y items_cotizacion usan ON DELETE SET NULL — no bloquean.
    // movimientos_inventario e historial_precios usan CASCADE — se limpian solos.
    const [repuestos, devoluciones, ordenesCompra] = await Promise.all([
      supabaseAdmin.from("repuestos_orden").select("id", { count: "exact", head: true }).eq("inventario_id", id),
      supabaseAdmin.from("items_devolucion").select("id", { count: "exact", head: true }).eq("inventario_id", id),
      supabaseAdmin.from("items_orden_compra").select("id", { count: "exact", head: true }).eq("inventario_id", id),
    ])

    const refs = {
      ordenesServicio: repuestos.count ?? 0,
      devoluciones: devoluciones.count ?? 0,
      ordenesCompra: ordenesCompra.count ?? 0,
    }
    const total = refs.ordenesServicio + refs.devoluciones + refs.ordenesCompra

    if (total > 0) {
      const detalles: string[] = []
      if (refs.ordenesServicio) detalles.push(cuantos(refs.ordenesServicio, "orden de servicio", "órdenes de servicio"))
      if (refs.devoluciones) detalles.push(cuantos(refs.devoluciones, "devolución", "devoluciones"))
      if (refs.ordenesCompra) detalles.push(cuantos(refs.ordenesCompra, "orden de compra", "órdenes de compra"))
      return NextResponse.json(
        {
          error: `Este item está en uso en ${detalles.join(", ")}. No se puede eliminar permanentemente; podés archivarlo.`,
          code: "HAS_REFERENCES",
          canArchive: true,
          references: refs,
        },
        { status: 409 }
      )
    }

    // Audit del hard delete (antes de borrar; el log sobrevive al item)
    if (userId) {
      createAuditLogger(organizationId!, userId, request)
        .delete("inventario", id, { ...pickAudited(existing), accion: "ELIMINADO" })
        .catch(() => {})
    }

    // Sin referencias bloqueantes: hard delete.
    const { error: deleteError } = await supabaseAdmin
      .from("inventario")
      .delete()
      .eq("id", id)
      .eq("organization_id", organizationId!)

    if (deleteError) {
      // Fallback defensivo: si una FK nueva apareció entre el chequeo y el delete.
      if ((deleteError as any).code === "23503") {
        return NextResponse.json(
          {
            error: "Este item está siendo usado en otros registros. Archivalo en su lugar.",
            code: "HAS_REFERENCES",
            canArchive: true,
          },
          { status: 409 }
        )
      }
      throw deleteError
    }

    return NextResponse.json({ success: true, archived: false })
  } catch (error) {
    console.error("Error deleting inventario:", error)
    return NextResponse.json(
      { error: "Error al eliminar item" },
      { status: 500 }
    )
  }
}

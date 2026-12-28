import { NextResponse } from "next/server"
import { revalidateTag } from "next/cache"
import { z } from "zod"
import { requireInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { depositoPorDefecto } from "@/lib/depositos"
import { tasasIvaOrganizacion, validarTasaIva } from "@/lib/inventario-iva"
import { planStock, type StockModo } from "@/lib/precios-import"

const updateSchema = z.object({
  id: z.string().min(1),
  precioCompraNuevo: z.number().min(0).nullable().optional(),
  precioVentaNuevo: z.number().min(0).nullable().optional(),
  // The number read from the spreadsheet, not the resulting stock: in "sumar" mode
  // the units that came in are added to the stock as it is when applying, so a sale
  // made between the preview and now is not overwritten.
  stockValor: z.number().int().min(0).max(1_000_000).nullable().optional(),
  // Tasa de IVA del Excel: vacía/ausente no toca la del producto. Se valida contra el país.
  ivaTasa: z.number().nullable().optional(),
})

const schema = z.object({
  updates: z.array(updateSchema).min(1, "No hay cambios para aplicar"),
  motivo: z.string().min(1).max(200).optional(),
  stockModo: z.enum(["sumar", "reemplazar"]).optional(),
})

// Chunk grande para mantener cada llamada RPC en una sola transacción razonable.
// Si el batch supera este tamaño, partimos en RPCs separadas (cada una atómica
// dentro de sí misma, no entre sí).
const RPC_BATCH_SIZE = 500
/** Ids por consulta: una lista larga en `.in()` no entra en la URL. */
const IDS_POR_CONSULTA = 200
// El stock va de a un producto (adjust_stock_atomic bloquea la fila y registra el
// movimiento): unos pocos a la vez para no tardar con planillas largas.
const STOCK_EN_PARALELO = 6

type StockError = { id: string; codigo: string | null; message: string }

type ItemStock = {
  id: string
  codigo: string | null
  stock: number | null
  trackea_series: boolean | null
  trackea_lotes: boolean | null
  es_kit: boolean | null
  tipo_kit: string | null
}

function mensajeErrorStock(err: { code?: string; message?: string }): string {
  if (err.code === "P0002") return "Producto no encontrado"
  if (err.code === "P0003") return "El stock no puede quedar negativo"
  if (err.code === "P0010") return "No hay stock suficiente en el depósito de tu sucursal"
  if (err.code === "P0011") return "La organización no tiene depósito principal configurado"
  return "No se pudo actualizar el stock"
}

export async function POST(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requireInventarioAccess()
    if (error) return error

    const body = await request.json()
    const { updates, motivo, stockModo } = schema.parse(body)

    const conStock = updates.filter((u) => u.stockValor != null)
    if (conStock.length > 0 && !stockModo) {
      return NextResponse.json(
        { error: "Elegí si el stock del Excel se suma o reemplaza al actual" },
        { status: 400 }
      )
    }

    // --- IVA: se valida cada tasa contra las del país de la organización ------
    const conIva = updates.filter((u) => u.ivaTasa != null)
    const ivaErrores: StockError[] = []
    const ivaValidos: Array<{ id: string; tasa: number }> = []
    if (conIva.length > 0) {
      const opciones = await tasasIvaOrganizacion(organizationId!)
      for (const u of conIva) {
        const mensaje = validarTasaIva(opciones, u.ivaTasa)
        if (mensaje) ivaErrores.push({ id: u.id, codigo: null, message: "IVA no admitido" })
        else ivaValidos.push({ id: u.id, tasa: u.ivaTasa! })
      }
    }

    // --- Lecturas del stock: antes de escribir nada, para que un error acá no deje
    // los precios cambiados y el stock sin tocar ------------------------------
    // Se vuelve a leer cada producto: el bloqueo (series, lotes, kit virtual) lo
    // decide el servidor, no la vista previa que mandó el navegador.
    const itemsStock = new Map<string, ItemStock>()
    let depositoId: string | null = null
    if (conStock.length > 0) {
      const ids = conStock.map((u) => u.id)
      for (let i = 0; i < ids.length; i += IDS_POR_CONSULTA) {
        const { data, error: dbError } = await supabaseAdmin
          .from("inventario")
          .select("id, codigo, stock, trackea_series, trackea_lotes, es_kit, tipo_kit")
          .eq("organization_id", organizationId!)
          .is("deleted_at", null)
          .in("id", ids.slice(i, i + IDS_POR_CONSULTA))
        if (dbError) throw dbError
        for (const row of (data ?? []) as ItemStock[]) itemsStock.set(row.id, row)
      }
      depositoId = await depositoPorDefecto({
        organizationId: organizationId!,
        role,
        userSucursalId: session?.user?.sucursalId ?? null,
      })
    }

    const conPrecio = updates.filter((u) => u.precioCompraNuevo != null || u.precioVentaNuevo != null)

    let totalUpdated = 0
    let totalSkipped = 0
    const notFound: string[] = []

    for (let i = 0; i < conPrecio.length; i += RPC_BATCH_SIZE) {
      const slice = conPrecio.slice(i, i + RPC_BATCH_SIZE).map((u) => ({
        id: u.id,
        precio_compra_nuevo: u.precioCompraNuevo ?? null,
        precio_venta_nuevo: u.precioVentaNuevo ?? null,
      }))

      const { data, error: rpcErr } = await supabaseAdmin.rpc("apply_precios_batch", {
        p_organization_id: organizationId!,
        p_user_id: userId ?? null,
        p_motivo: motivo ?? null,
        p_updates: slice,
      })

      if (rpcErr) throw rpcErr

      const result = data as { updated: number; skipped: number; notFound: string[] }
      totalUpdated += result.updated ?? 0
      totalSkipped += result.skipped ?? 0
      if (Array.isArray(result.notFound) && result.notFound.length > 0) {
        notFound.push(...result.notFound)
      }
    }

    if (conPrecio.length > 0 && conStock.length === 0 && ivaValidos.length === 0 && totalUpdated === 0 && notFound.length === conPrecio.length) {
      return NextResponse.json(
        { error: "Ningún ítem pertenece a tu organización" },
        { status: 403 }
      )
    }

    // --- IVA ------------------------------------------------------------------
    let ivaActualizados = 0
    const porTasa = new Map<number, string[]>()
    for (const v of ivaValidos) porTasa.set(v.tasa, [...(porTasa.get(v.tasa) ?? []), v.id])
    for (const [tasa, ids] of porTasa) {
      for (let i = 0; i < ids.length; i += IDS_POR_CONSULTA) {
        const { data, error: dbError } = await supabaseAdmin
          .from("inventario")
          .update({ iva_tasa: tasa })
          .eq("organization_id", organizationId!)
          .is("deleted_at", null)
          .in("id", ids.slice(i, i + IDS_POR_CONSULTA))
          .select("id")
        if (dbError) throw dbError
        ivaActualizados += (data ?? []).length
      }
    }

    // --- Stock ---------------------------------------------------------------
    let stockActualizados = 0
    const stockErrores: StockError[] = []
    const stockSaltados: StockError[] = []

    if (conStock.length > 0 && stockModo) {
      const observacion = motivo ? `Importación desde Excel: ${motivo}` : "Importación desde Excel"

      const tareas = conStock.map((u) => async () => {
        const item = itemsStock.get(u.id)
        if (!item) {
          stockErrores.push({ id: u.id, codigo: null, message: "Producto no encontrado" })
          return
        }
        const plan = planStock(item, u.stockValor!, stockModo as StockModo)
        if (plan.bloqueo) {
          stockSaltados.push({ id: u.id, codigo: item.codigo, message: plan.bloqueo })
          return
        }
        const { data, error: rpcErr } = await supabaseAdmin.rpc("adjust_stock_atomic", {
          p_inventario_id: u.id,
          p_organization_id: organizationId!,
          p_user_id: userId!,
          p_mode: stockModo === "sumar" ? "delta" : "absolute",
          p_value: u.stockValor!,
          p_motivo: observacion,
          p_tipo: stockModo === "sumar" ? "ENTRADA" : "AJUSTE",
          p_referencia_tipo: "IMPORTACION_EXCEL",
          p_deposito_id: depositoId,
        })
        if (rpcErr) {
          if (!rpcErr.code || !rpcErr.code.startsWith("P00")) {
            console.error("Error importando stock:", u.id, rpcErr)
          }
          stockErrores.push({ id: u.id, codigo: item.codigo, message: mensajeErrorStock(rpcErr) })
          return
        }
        if ((data as { changed?: boolean } | null)?.changed) stockActualizados++
      })

      let next = 0
      const worker = async () => {
        while (next < tareas.length) {
          const k = next++
          await tareas[k]()
        }
      }
      await Promise.all(Array.from({ length: Math.min(STOCK_EN_PARALELO, tareas.length) }, worker))
    }

    // Los ítems del catálogo vinculados a inventario muestran su precio y stock.
    if (totalUpdated > 0 || stockActualizados > 0 || ivaActualizados > 0) revalidateTag("catalogo", "max")

    return NextResponse.json({
      updated: totalUpdated,
      skipped: totalSkipped,
      notFound,
      stockActualizados,
      ivaActualizados,
      ivaErrores,
      stockSaltados,
      stockErrores,
    })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error executing precios import:", err)
    return NextResponse.json({ error: "Error al aplicar los cambios" }, { status: 500 })
  }
}

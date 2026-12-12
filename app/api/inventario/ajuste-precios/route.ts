import { NextResponse } from "next/server"
import { z } from "zod"
import { requireInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarConfigMoneda } from "@/lib/currency/tipo-cambio.server"
import { decimalesDe } from "@/lib/currency/convert"
import {
  calcularAjuste,
  PORCENTAJE_MAX,
  PORCENTAJE_MIN,
  REDONDEOS_AJUSTE,
} from "@/lib/servicios/ajuste-precios"
import { MAX_IDS_ACCION_MASIVA } from "@/lib/inventario-bulk"
import { motivoAjustePrecios } from "@/lib/inventario/ajuste-precios"

const ajusteSchema = z.object({
  ids: z
    .array(z.string().min(1))
    .min(1, "Elegí al menos un ítem")
    .max(MAX_IDS_ACCION_MASIVA, `No se pueden ajustar más de ${MAX_IDS_ACCION_MASIVA} ítems por vez`),
  campo: z.enum(["precioVenta", "precioCompra"]),
  porcentaje: z
    .number()
    .min(PORCENTAJE_MIN, `El porcentaje no puede ser menor a ${PORCENTAJE_MIN}%`)
    .max(PORCENTAJE_MAX, `El porcentaje no puede superar ${PORCENTAJE_MAX}%`)
    .refine((n) => n !== 0, "El porcentaje no puede ser 0"),
  redondeo: z
    .number()
    .refine((n) => (REDONDEOS_AJUSTE as readonly number[]).includes(n), "Redondeo inválido"),
})

/** Ítems por llamada a apply_precios_batch (una transacción cada una). */
const TANDA = 200

// POST /api/inventario/ajuste-precios
// Ajusta el precio de venta o el costo de los ítems indicados en un porcentaje,
// con redondeo. El cálculo se rehace acá con los precios guardados (no se
// confía en la vista previa) y se aplica con apply_precios_batch, que deja una
// fila en el historial de precios con el usuario y el motivo.
export async function POST(request: Request) {
  try {
    const { error, organizationId, userId } = await requireInventarioAccess()
    if (error) return error

    const parsed = ajusteSchema.parse(await request.json())
    const ids = [...new Set(parsed.ids)]
    const columna = parsed.campo === "precioCompra" ? "precio_compra" : "precio_venta"

    const filas: any[] = []
    for (let i = 0; i < ids.length; i += TANDA) {
      const { data, error: dbError } = await supabaseAdmin
        .from("inventario")
        .select(`id, ${columna}, moneda`)
        .eq("organization_id", organizationId!)
        .is("deleted_at", null)
        .in("id", ids.slice(i, i + TANDA))
      if (dbError) throw dbError
      filas.push(...(data ?? []))
    }

    const { config } = await cargarConfigMoneda(organizationId!)
    const cambios = calcularAjuste(
      filas.map((f) => ({ id: f.id, precio: Number(f[columna]) || 0, moneda: f.moneda ?? null })),
      parsed.porcentaje,
      { redondeo: parsed.redondeo, decimalesLocal: decimalesDe(config.monedaLocal) }
    )

    const motivo = motivoAjustePrecios(parsed.campo, parsed.porcentaje, parsed.redondeo)
    const clave = parsed.campo === "precioCompra" ? "precio_compra_nuevo" : "precio_venta_nuevo"
    let actualizados = 0
    for (let i = 0; i < cambios.length; i += TANDA) {
      const { data, error: rpcError } = await supabaseAdmin.rpc("apply_precios_batch", {
        p_organization_id: organizationId!,
        p_user_id: userId ?? null,
        p_motivo: motivo,
        p_updates: cambios.slice(i, i + TANDA).map((c) => ({ id: c.id, [clave]: c.despues })),
      })
      if (rpcError) throw rpcError
      actualizados += (data as { updated?: number } | null)?.updated ?? 0
    }

    return NextResponse.json({ actualizados, sinCambios: ids.length - actualizados })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error ajustando precios de inventario:", err)
    return NextResponse.json({ error: "Error al ajustar los precios" }, { status: 500 })
  }
}

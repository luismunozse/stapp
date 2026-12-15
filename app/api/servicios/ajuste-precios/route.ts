import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarConfigMoneda } from "@/lib/currency/tipo-cambio.server"
import { decimalesDe } from "@/lib/currency/convert"
import {
  calcularAjuste,
  PORCENTAJE_MAX,
  PORCENTAJE_MIN,
  REDONDEOS_AJUSTE,
} from "@/lib/servicios/ajuste-precios"
import { leerVariantes } from "@/lib/servicios/variantes"

const ajusteSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, "Elegí al menos un servicio").max(1000),
  porcentaje: z
    .number()
    .min(PORCENTAJE_MIN, `El porcentaje no puede ser menor a ${PORCENTAJE_MIN}%`)
    .max(PORCENTAJE_MAX, `El porcentaje no puede superar ${PORCENTAJE_MAX}%`)
    .refine((n) => n !== 0, "El porcentaje no puede ser 0"),
  redondeo: z
    .number()
    .refine((n) => (REDONDEOS_AJUSTE as readonly number[]).includes(n), "Redondeo inválido"),
})

/** Cuántos UPDATE se mandan en paralelo: el catálogo de un taller es chico, pero no queremos ráfagas de cientos. */
const LOTE = 10

// POST - Ajusta en bloque el precio de los servicios indicados. Solo ADMIN.
// El cálculo se rehace acá con los precios guardados (no se confía en la vista
// previa del cliente), y cada UPDATE exige que el precio siga siendo el leído:
// si otro usuario lo cambió en el medio, esa fila se omite en lugar de pisarla.
export async function POST(request: Request) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const parsed = ajusteSchema.parse(await request.json())
    const ids = [...new Set(parsed.ids)]

    const { data: filas, error: dbError } = await supabaseAdmin
      .from("servicios")
      .select("id, precio, moneda, variantes")
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .in("id", ids)

    if (dbError) {
      console.error("Error leyendo servicios para el ajuste:", dbError)
      return NextResponse.json({ error: "Error al ajustar los precios" }, { status: 500 })
    }

    const { config } = await cargarConfigMoneda(organizationId!)
    const cambios = calcularAjuste(
      (filas ?? []).map((f: any) => ({
        id: f.id,
        precio: Number(f.precio),
        moneda: f.moneda ?? null,
        variantes: leerVariantes(f.variantes),
      })),
      parsed.porcentaje,
      { redondeo: parsed.redondeo, decimalesLocal: decimalesDe(config.monedaLocal) }
    )

    let actualizados = 0
    let fallidos = 0
    for (let i = 0; i < cambios.length; i += LOTE) {
      const resultados = await Promise.all(
        cambios.slice(i, i + LOTE).map((c) =>
          supabaseAdmin
            .from("servicios")
            // Las variantes se reescriben con la lista leída recién: si otro usuario
            // cambió el precio base en el medio, la guarda de abajo omite la fila entera.
            .update(c.variantes ? { precio: c.despues, variantes: c.variantes } : { precio: c.despues })
            .eq("id", c.id)
            .eq("organization_id", organizationId!)
            .eq("precio", c.antes)
            .is("deleted_at", null)
            .select("id")
        )
      )
      for (const r of resultados) {
        if (r.error) {
          console.error("Error ajustando precio de servicio:", r.error)
          fallidos++
        } else if ((r.data ?? []).length > 0) {
          actualizados++
        }
      }
    }

    return NextResponse.json({
      actualizados,
      fallidos,
      // Pedidos que no se tocaron: ya no existen, no cambian con el redondeo, o los cambió otro usuario.
      sinCambios: ids.length - actualizados - fallidos,
    })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error ajustando precios de servicios:", err)
    return NextResponse.json({ error: "Error al ajustar los precios" }, { status: 500 })
  }
}

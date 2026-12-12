import { NextResponse } from "next/server"
import { z } from "zod"
import { requireInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { traerTodas } from "@/lib/supabase-paginar"
import {
  DIAS_CONSUMO_DEFAULT,
  DIAS_CONSUMO_OPCIONES,
  agruparPorValor,
  cambiosDeMinimo,
  type SugerenciaMinimo,
} from "@/lib/inventario/stock-minimo"

/** Ids por UPDATE: una lista larga en `.in()` no entra en la URL. */
const TANDA_IDS = 200

function parsearDias(valor: unknown): number {
  const n = Number(valor)
  return (DIAS_CONSUMO_OPCIONES as readonly number[]).includes(n) ? n : DIAS_CONSUMO_DEFAULT
}

/** Sugerencias de la org: consumo (RPC de la migración 441) + datos del ítem. */
async function cargarSugerencias(organizationId: string, dias: number) {
  const [{ data: sugerencias, error: rpcError }, { data: items, error: itemsError }, { data: org }] =
    await Promise.all([
      // Paginado: la RPC devuelve una fila por ítem y PostgREST corta en 1000.
      traerTodas<any>(() =>
        supabaseAdmin
          .rpc("sugerir_stock_minimo", { p_organization_id: organizationId, p_dias: dias })
          .order("inventario_id")
      ),
      traerTodas<any>(() =>
        supabaseAdmin
          .from("inventario")
          .select("id, codigo, nombre, stock, stock_minimo")
          .eq("organization_id", organizationId)
          .is("deleted_at", null)
          .order("id")
      ),
      supabaseAdmin.from("organizations").select("umbral_stock_bajo").eq("id", organizationId).single(),
    ])
  if (rpcError) throw rpcError
  if (itemsError) throw itemsError

  const porId = new Map<string, any>()
  for (const s of (sugerencias ?? []) as any[]) porId.set(s.inventario_id, s)

  const resultado: SugerenciaMinimo[] = []
  for (const it of items) {
    const s = porId.get(it.id)
    if (!s) continue
    resultado.push({
      id: it.id,
      codigo: it.codigo ?? null,
      nombre: it.nombre,
      stock: Number(it.stock) || 0,
      stockMinimo: it.stock_minimo ?? null,
      consumo: Number(s.consumo) || 0,
      leadTimeDias: Number(s.lead_time_dias) || 7,
      sugerido: Number(s.sugerido) || 0,
    })
  }
  return { items: resultado, umbralGeneral: org?.umbral_stock_bajo ?? 5 }
}

// GET /api/inventario/stock-minimo?dias=90
// Mínimo sugerido de cada ítem activo según su consumo.
export async function GET(request: Request) {
  try {
    const { error, organizationId } = await requireInventarioAccess()
    if (error) return error

    const dias = parsearDias(new URL(request.url).searchParams.get("dias"))
    const { items, umbralGeneral } = await cargarSugerencias(organizationId!, dias)
    return NextResponse.json({ dias, umbralGeneral, items }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Error sugiriendo stock mínimo:", error)
    return NextResponse.json({ error: "Error al calcular el stock mínimo sugerido" }, { status: 500 })
  }
}

const aplicarSchema = z.object({
  dias: z.number().int(),
  reemplazarPropios: z.boolean(),
  incluirSinConsumo: z.boolean(),
})

// POST /api/inventario/stock-minimo
// Aplica las sugerencias. Se recalculan acá (no se confía en valores del
// cliente) con las mismas opciones que vio el usuario en la vista previa.
export async function POST(request: Request) {
  try {
    const { error, organizationId } = await requireInventarioAccess()
    if (error) return error

    const body = aplicarSchema.parse(await request.json())
    const dias = parsearDias(body.dias)
    const { items } = await cargarSugerencias(organizationId!, dias)
    const cambios = cambiosDeMinimo(items, body)

    let actualizados = 0
    for (const [valor, ids] of agruparPorValor(cambios)) {
      for (let i = 0; i < ids.length; i += TANDA_IDS) {
        const { data, error: dbError } = await supabaseAdmin
          .from("inventario")
          .update({ stock_minimo: valor, updated_at: new Date().toISOString() })
          .eq("organization_id", organizationId!)
          .is("deleted_at", null)
          .in("id", ids.slice(i, i + TANDA_IDS))
          .select("id")
        if (dbError) throw dbError
        actualizados += data?.length ?? 0
      }
    }

    return NextResponse.json({ actualizados })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0].message }, { status: 400 })
    }
    console.error("Error aplicando stock mínimo:", error)
    return NextResponse.json({ error: "Error al aplicar el stock mínimo" }, { status: 500 })
  }
}

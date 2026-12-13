import { NextResponse } from "next/server"
import { requirePosAccess, soloVeSusVentas } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaLectura } from "@/lib/sucursal"
import { saldoPendienteVenta } from "@/lib/db-utils"
import { traerTodas } from "@/lib/supabase-paginar"
import { aplicarFiltroCobro } from "@/lib/ventas/cobro-pendiente"

// GET /api/ventas/pendientes
// Cuántas ventas tienen saldo por cobrar y cuánto suman, con el mismo alcance
// que el listado (el vendedor ve solo las suyas; la sucursal según el rol).
// Alimenta el aviso de arriba de la lista de ventas.
export async function GET() {
  try {
    const { error, organizationId, userId, role, session } = await requirePosAccess()
    if (error) return error

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    const { data, error: dbError } = await traerTodas<any>(() => {
      let q = supabaseAdmin
        .from("ventas")
        .select("id, total, monto_abonado, devoluciones_venta (monto_aplicado_deuda)")
        .eq("organization_id", organizationId!)
      q = aplicarFiltroCobro(q, "pendiente")
      if (soloVeSusVentas(role)) q = q.eq("vendedor_id", userId!)
      if (!filtro.verTodas && filtro.sucursalId) q = q.eq("sucursal_id", filtro.sucursalId)
      return q.order("id")
    })
    if (dbError) throw dbError

    let cantidad = 0
    let saldo = 0
    for (const v of data) {
      // Una devolución puede haber cubierto la deuda aunque el estado siga "pendiente".
      const s = saldoPendienteVenta(v)
      if (s > 0) {
        cantidad++
        saldo += s
      }
    }

    return NextResponse.json(
      { cantidad, saldo: Math.round(saldo * 100) / 100 },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    console.error("Error contando ventas pendientes de cobro:", error)
    return NextResponse.json({ error: "Error al obtener las ventas pendientes" }, { status: 500 })
  }
}

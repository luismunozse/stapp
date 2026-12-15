import { NextResponse } from "next/server"
import { requirePosAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { saldoPendienteVenta } from "@/lib/db-utils"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import { prepararFiltrosListado } from "@/lib/ventas/filtros-listado"

// GET /api/ventas/totales?<mismos filtros que GET /api/ventas>
// Totales de lo que muestra la lista con esos filtros: cuántas ventas, cuánto
// suman, cuánto se cobró y cuánto falta (de las completadas) y cuántas anuladas.
export async function GET(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requirePosAccess()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const filtros = await prepararFiltrosListado(searchParams, {
      organizationId: organizationId!,
      userId: userId!,
      role,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    const filas = await traerTodasOFallar<any>(() =>
      filtros
        .aplicar(
          supabaseAdmin
            .from("ventas")
            .select("id, total, monto_abonado, estado, devoluciones_venta (monto_aplicado_deuda)")
            .eq("organization_id", organizationId!)
        )
        .order("id")
    )

    let cantidad = 0
    let total = 0
    let cobrado = 0
    let pendiente = 0
    let anuladas = 0
    for (const v of filas) {
      if (v.estado === "ANULADA") {
        anuladas++
        continue
      }
      cantidad++
      total += Number(v.total) || 0
      cobrado += Number(v.monto_abonado) || 0
      pendiente += saldoPendienteVenta(v)
    }
    const r = (n: number) => Math.round(n * 100) / 100

    return NextResponse.json(
      { cantidad, total: r(total), cobrado: r(cobrado), pendiente: r(pendiente), anuladas },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (error) {
    console.error("Error calculando totales de ventas:", error)
    return NextResponse.json({ error: "Error al calcular los totales" }, { status: 500 })
  }
}

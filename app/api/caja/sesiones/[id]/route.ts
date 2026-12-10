import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { fetchMovimientosDia, computeTotales } from "@/lib/caja-utils"
import { sucursalParaLectura } from "@/lib/sucursal"

// GET - Detalle completo de una sesión
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Detalle de un cierre ya hecho: es histórico financiero, del mismo
    // lado del corte que el historial y el export CSV. El vendedor opera su
    // turno, no audita los cerrados.
    const { error, organizationId, role, session } = await requireAdmin()
    if (error) return error

    const { id } = await params

    const filtro = await sucursalParaLectura({
      role,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    let sesionQuery = supabaseAdmin
      .from("sesiones_caja")
      .select(`
        *,
        usuario_apertura:users!sesiones_caja_usuario_apertura_id_fkey(id, nombre),
        usuario_cierre:users!sesiones_caja_usuario_cierre_id_fkey(id, nombre)
      `)
      .eq("id", id)
      .eq("organization_id", organizationId!)

    if (!filtro.verTodas && filtro.sucursalId) {
      sesionQuery = sesionQuery.eq("sucursal_id", filtro.sucursalId)
    }

    const { data: sesion } = await sesionQuery.single()

    if (!sesion) {
      return NextResponse.json({ error: "Sesión no encontrada" }, { status: 404 })
    }

    // Obtener movimientos del período de la sesión, scoped a la sucursal de la sesión
    const fechaDesde = sesion.opened_at
    const fechaHasta = sesion.closed_at || new Date().toISOString()

    const movimientos = await fetchMovimientosDia(
      organizationId!,
      fechaDesde,
      fechaHasta,
      undefined,
      sesion.sucursal_id ?? null,
    )
    const totales = computeTotales(movimientos)

    return NextResponse.json({
      sesion: {
        id: sesion.id,
        estado: sesion.estado,
        fecha: sesion.fecha,
        saldoInicial: parseFloat(sesion.saldo_inicial || "0"),
        // `!= null`: un total guardado en 0 es el dato del cierre, no "sin dato"
        // (con `?` un 0 se pisaba con el recálculo en vivo o salía como null).
        totalIngresos: sesion.total_ingresos != null ? parseFloat(sesion.total_ingresos) : totales.totalIngresos,
        totalEgresos: sesion.total_egresos != null ? parseFloat(sesion.total_egresos) : totales.totalEgresos,
        totalIngresosEfectivo: sesion.total_ingresos_efectivo != null ? parseFloat(sesion.total_ingresos_efectivo) : totales.totalIngresosEfectivo,
        totalEgresosEfectivo: sesion.total_egresos_efectivo != null ? parseFloat(sesion.total_egresos_efectivo) : totales.totalEgresosEfectivo,
        conteoFisico: sesion.conteo_fisico != null ? parseFloat(sesion.conteo_fisico) : null,
        diferencia: sesion.diferencia != null ? parseFloat(sesion.diferencia) : null,
        observacionesCierre: sesion.observaciones_cierre,
        usuarioApertura: sesion.usuario_apertura
          ? { id: sesion.usuario_apertura.id, nombre: sesion.usuario_apertura.nombre }
          : null,
        usuarioCierre: sesion.usuario_cierre
          ? { id: sesion.usuario_cierre.id, nombre: sesion.usuario_cierre.nombre }
          : null,
        openedAt: sesion.opened_at,
        closedAt: sesion.closed_at,
      },
      movimientos,
      ...totales,
    })
  } catch (err) {
    console.error("Error fetching sesion detail:", err)
    return NextResponse.json({ error: "Error al obtener sesión" }, { status: 500 })
  }
}

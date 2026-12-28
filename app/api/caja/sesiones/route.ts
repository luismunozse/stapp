import { NextResponse } from "next/server"
import { requireAdmin, requirePosAccess, requireCajaAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { resolverDestinoVenta, sucursalParaEscritura, sucursalParaLectura } from "@/lib/sucursal"
import { z } from "zod"
import { DEFAULT_TIMEZONE, todayInTimeZone } from "@/lib/timezone"

const aperturaSchema = z.object({
  saldoInicial: z.number().min(0, "El saldo inicial no puede ser negativo"),
})

// GET - Obtener sesión actual o historial
//
// Un handler, dos permisos, porque son dos lecturas distintas con dos públicos
// distintos:
//
//   ?current=true  -> ¿hay caja abierta en mi sucursal? La pide el POS
//                     (components/pos/pos-terminal.tsx) para enganchar la venta
//                     a la sesión. Va por requirePosAccess: si la cerráramos
//                     detrás del permiso de caja, el vendedor no podría vender.
//
//   sin ?current   -> historial de sesiones CERRADAS. Es histórico financiero
//                     de la organización, del mismo lado del corte que el
//                     export CSV: requireAdmin.
//
// Antes las dos iban por requireAuth, así que cualquier rol autenticado leía
// el historial completo de cierres.
const MAXIMO_CIERRES = 50

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const current = searchParams.get("current")
    const desde = searchParams.get("desde")
    const hasta = searchParams.get("hasta")

    const { error, organizationId, role, session } =
      current === "true" ? await requirePosAccess() : await requireAdmin()
    if (error) return error

    const filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })

    if (current === "true") {
      // La caja que importa es la de la sucursal donde cae la venta (la que la
      // va a arquear, y la que mira POST /api/ventas si la org exige caja
      // abierta). Un ADMIN en "todas las sucursales" vende desde la que resuelve
      // resolverDestinoVenta; sin esto se miraba cualquier sesión abierta de la
      // org, y con dos abiertas maybeSingle fallaba y el POS decía "cerrada".
      const sucursalCaja = filtro.verTodas
        ? (
            await resolverDestinoVenta({
              role,
              organizationId: organizationId!,
              userSucursalId: session!.user.sucursalId ?? null,
            })
          ).sucursalId
        : filtro.sucursalId
      let currentQuery = supabaseAdmin
        .from("sesiones_caja")
        .select("*, users!sesiones_caja_usuario_apertura_id_fkey(id, nombre)")
        .eq("organization_id", organizationId!)
        .eq("estado", "ABIERTA")
      if (sucursalCaja) {
        currentQuery = currentQuery.eq("sucursal_id", sucursalCaja)
      }
      const { data: filas, error: errorLectura } = await currentQuery.order("opened_at", { ascending: false }).limit(1)
      // Una consulta fallida no es "caja cerrada": con "exigir caja abierta" frenaría las ventas.
      if (errorLectura) throw errorLectura
      const sesion = Array.isArray(filas) ? filas[0] ?? null : null

      return NextResponse.json({
        sesion: sesion
          ? {
              id: sesion.id,
              estado: sesion.estado,
              fecha: sesion.fecha,
              saldoInicial: parseFloat(sesion.saldo_inicial),
              openedAt: sesion.opened_at,
              usuarioApertura: sesion.users
                ? { id: sesion.users.id, nombre: sesion.users.nombre }
                : null,
            }
          : null,
      })
    }

    // Historial de sesiones cerradas
    let query = supabaseAdmin
      .from("sesiones_caja")
      .select(`
        *,
        usuario_apertura:users!sesiones_caja_usuario_apertura_id_fkey(id, nombre),
        usuario_cierre:users!sesiones_caja_usuario_cierre_id_fkey(id, nombre)
      `)
      .eq("organization_id", organizationId!)
      .eq("estado", "CERRADA")
      .order("fecha", { ascending: false })

    if (!filtro.verTodas && filtro.sucursalId) {
      query = query.eq("sucursal_id", filtro.sucursalId)
    }

    if (desde) query = query.gte("fecha", desde)
    if (hasta) query = query.lte("fecha", hasta)

    // Una de más, para saber si quedaron cierres afuera.
    const { data: sesiones, error: errorLectura } = await query.limit(MAXIMO_CIERRES + 1)
    if (errorLectura) throw errorLectura

    return NextResponse.json({
      hayMas: (sesiones || []).length > MAXIMO_CIERRES,
      sesiones: (sesiones || []).slice(0, MAXIMO_CIERRES).map((s) => ({
        id: s.id,
        estado: s.estado,
        fecha: s.fecha,
        saldoInicial: parseFloat(s.saldo_inicial || "0"),
        // `!= null`: un total en 0 es un dato (caja sin movimientos, arqueo
        // cuadrado), no "sin dato".
        totalIngresos: s.total_ingresos != null ? parseFloat(s.total_ingresos) : null,
        totalEgresos: s.total_egresos != null ? parseFloat(s.total_egresos) : null,
        totalIngresosEfectivo: s.total_ingresos_efectivo != null ? parseFloat(s.total_ingresos_efectivo) : null,
        totalEgresosEfectivo: s.total_egresos_efectivo != null ? parseFloat(s.total_egresos_efectivo) : null,
        conteoFisico: s.conteo_fisico != null ? parseFloat(s.conteo_fisico) : null,
        diferencia: s.diferencia != null ? parseFloat(s.diferencia) : null,
        observacionesCierre: s.observaciones_cierre,
        usuarioApertura: s.usuario_apertura
          ? { id: s.usuario_apertura.id, nombre: s.usuario_apertura.nombre }
          : null,
        usuarioCierre: s.usuario_cierre
          ? { id: s.usuario_cierre.id, nombre: s.usuario_cierre.nombre }
          : null,
        openedAt: s.opened_at,
        closedAt: s.closed_at,
      })),
    })
  } catch (err) {
    console.error("Error fetching sesiones caja:", err)
    return NextResponse.json({ error: "Error al obtener sesiones" }, { status: 500 })
  }
}

// POST - Abrir nueva sesión de caja
export async function POST(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requireCajaAccess()
    if (error) return error

    const body = await request.json()
    const parsed = aperturaSchema.parse(body)

    const sucursalId = await sucursalParaEscritura({
      role,
      organizationId: organizationId!,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    // Verificar que no hay sesión abierta para esta sucursal
    const { data: existente } = await supabaseAdmin
      .from("sesiones_caja")
      .select("id")
      .eq("organization_id", organizationId!)
      .eq("estado", "ABIERTA")
      .eq("sucursal_id", sucursalId!)
      .maybeSingle()

    if (existente) {
      return NextResponse.json(
        { error: "Ya hay una sesión de caja abierta" },
        { status: 400 }
      )
    }

    // `fecha` es el día de caja de la ORGANIZACIÓN: con el día UTC, una caja
    // abierta después de las 21:00 de Argentina quedaba fechada mañana.
    const { data: orgTz } = await supabaseAdmin
      .from("organizations")
      .select("zona_horaria")
      .eq("id", organizationId!)
      .single()
    const tz = orgTz?.zona_horaria || DEFAULT_TIMEZONE

    const { data: sesion, error: insertError } = await supabaseAdmin
      .from("sesiones_caja")
      .insert({
        organization_id: organizationId!,
        sucursal_id: sucursalId,
        usuario_apertura_id: userId!,
        saldo_inicial: parsed.saldoInicial,
        estado: "ABIERTA",
        fecha: todayInTimeZone(tz),
      })
      .select("*")
      .single()

    if (insertError) {
      // El índice único parcial (idx_sesiones_caja_sucursal_abierta) puede
      // dispararse si el pre-check pasó pero otra request abrió la caja primero
      // (race / doble-click). Mapear a un 409 legible en vez de un 500 genérico.
      if (insertError.code === "23505") {
        return NextResponse.json(
          { error: "Ya hay una sesión de caja abierta" },
          { status: 409 }
        )
      }
      console.error("Error creating sesion:", insertError)
      return NextResponse.json({ error: "Error al abrir caja" }, { status: 500 })
    }

    return NextResponse.json({ sesion }, { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error opening caja:", err)
    return NextResponse.json({ error: "Error al abrir caja" }, { status: 500 })
  }
}

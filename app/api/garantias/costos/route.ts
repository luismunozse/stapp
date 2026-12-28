import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { assertSucursalEnOrg, sucursalParaLectura, type ResultadoLectura } from "@/lib/sucursal"
import { DEFAULT_TIMEZONE, dayRangeUtc, todayInTimeZone } from "@/lib/timezone"
import { ETIQUETAS_PERIODO, resolverPeriodo } from "@/lib/ventas/periodo-resumen"
import { leerIngresosPeriodo } from "@/lib/reportes/ingresos-periodo"
import { diaCalendario, diasEntre } from "@/lib/garantias/estado"
import { resumirCostos, type CostoReclamo, type RespuestaCostos, type RmaPendiente } from "@/lib/garantias/costos"

/**
 * GET /api/garantias/costos — cuánto costaron las garantías del período y qué
 * devolvió el proveedor (446, solo ADMIN).
 *
 * Query: periodo (hoy | semana | mes | mes_anterior | 30d | rango), desde y
 * hasta (con rango), sucursal ("todas" o un id; sin ella, el selector global).
 *
 * Un reclamo cuenta en el período en que se aceptó. Lo recuperado es el de esos
 * mismos reclamos, aunque el proveedor haya respondido después. Lo facturado es
 * el total del resumen de ingresos en las mismas fechas y sucursal.
 */
export async function GET(request: Request) {
  try {
    const { error, organizationId, role, session } = await requireAdmin()
    if (error) return error
    const params = new URL(request.url).searchParams

    let filtro: ResultadoLectura
    const pedida = params.get("sucursal")
    if (pedida === "todas") {
      filtro = { sucursalId: null, verTodas: true }
    } else if (pedida) {
      if (!(await assertSucursalEnOrg(pedida, organizationId!))) {
        return NextResponse.json({ error: "Esa sucursal no existe." }, { status: 404 })
      }
      filtro = { sucursalId: pedida, verTodas: false }
    } else {
      filtro = await sucursalParaLectura({ role, userSucursalId: session!.user.sucursalId ?? null })
    }

    const { data: org, error: errOrg } = await supabaseAdmin
      .from("organizations")
      .select("zona_horaria")
      .eq("id", organizationId!)
      .single()
    if (errOrg) throw errOrg
    const tz: string = org?.zona_horaria || DEFAULT_TIMEZONE
    const hoy = todayInTimeZone(tz)
    const periodo = resolverPeriodo(
      { periodo: params.get("periodo"), desde: params.get("desde"), hasta: params.get("hasta") },
      hoy
    )
    const desdeISO = dayRangeUtc(periodo.actual.desde, tz).desde
    const hastaISO = dayRangeUtc(periodo.actual.hasta, tz).hasta

    const [costosR, ingresos] = await Promise.all([
      supabaseAdmin.rpc("costos_garantias", {
        p_org_id: organizationId!,
        p_desde: desdeISO,
        p_hasta: hastaISO,
        p_sucursal_id: filtro.verTodas ? null : filtro.sucursalId,
      }),
      leerIngresosPeriodo({ organizationId: organizationId!, desdeISO, hastaISO, filtro }),
    ])
    if (costosR.error) throw costosR.error
    const { reclamos, pendientes } = costosR.data as unknown as { reclamos: CostoReclamo[]; pendientes: RmaPendiente[] }

    const respuesta: RespuestaCostos = {
      periodo: { id: periodo.periodo, etiqueta: ETIQUETAS_PERIODO[periodo.periodo], ...periodo.actual },
      resumen: resumirCostos(reclamos, ingresos.totalIngresos),
      reclamos,
      // Antigüedad: desde que se envió o, si no se envió, desde que se cargó.
      pendientes: pendientes.map((p) => ({
        ...p,
        dias: Math.max(diasEntre(p.fechaEnvio ?? diaCalendario(p.creado, tz), hoy), 0),
      })),
    }
    return NextResponse.json(respuesta)
  } catch (err) {
    console.error("Error calculando el costo de las garantías:", err)
    return NextResponse.json({ error: "Error al calcular el costo de las garantías" }, { status: 500 })
  }
}

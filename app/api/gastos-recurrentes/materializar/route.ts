import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaEscritura } from "@/lib/sucursal"
import { esErrorColumnaOrigen, sinOrigen } from "@/lib/caja-utils"
import { DEFAULT_TIMEZONE, todayInTimeZone } from "@/lib/timezone"

/**
 * Materializa todos los gastos recurrentes vencidos (proximo_vencimiento <= hoy)
 * de la organización del usuario.
 *
 * Para cada gasto vencido:
 *   1. Crea un movimiento_caja tipo EGRESO con es_recurrente = true
 *   2. Actualiza ultimo_generado y avanza proximo_vencimiento según la frecuencia
 *
 * Pensado para llamarse:
 *   - Manualmente desde un botón ("Generar gastos vencidos")
 *   - Automáticamente al entrar a /caja (best-effort)
 *   - Vía cron externo si se quiere automatizar 100%
 */
export async function POST() {
  try {
    const { error, session, organizationId, userId, role } = await requireAdmin()
    if (error) return error

    const sucursalId = await sucursalParaEscritura({
      role,
      organizationId: organizationId!,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    if (!sucursalId) {
      return NextResponse.json(
        { error: "La organización no tiene sucursal principal configurada" },
        { status: 500 }
      )
    }

    // "Hoy" es el día de la organización: con el día UTC, después de las 21:00
    // de Argentina se generaban los gastos que vencen mañana.
    const { data: orgTz } = await supabaseAdmin
      .from("organizations")
      .select("zona_horaria")
      .eq("id", organizationId!)
      .single()
    const hoy = todayInTimeZone(orgTz?.zona_horaria || DEFAULT_TIMEZONE)

    const { data: vencidos } = await supabaseAdmin
      .from("gastos_recurrentes")
      .select("*")
      .eq("organization_id", organizationId!)
      .eq("activo", true)
      .lte("proximo_vencimiento", hoy)

    if (!vencidos || vencidos.length === 0) {
      return NextResponse.json({ generados: 0, movimientos: [] })
    }

    // Buscar sesión abierta (opcional), scoped a la misma sucursal de los
    // movimientos para no enlazarlos a la sesión de otra sucursal.
    let sesionQuery = supabaseAdmin
      .from("sesiones_caja")
      .select("id")
      .eq("organization_id", organizationId!)
      .eq("estado", "ABIERTA")
    if (sucursalId) sesionQuery = sesionQuery.eq("sucursal_id", sucursalId)
    const { data: sesionAbierta } = await sesionQuery.maybeSingle()

    // Buscar afecta_rentabilidad de cada categoría
    const categoriaIds = Array.from(
      new Set(vencidos.map((g: any) => g.categoria_gasto_id).filter(Boolean))
    )
    const categoriasMap: Record<string, boolean> = {}
    if (categoriaIds.length > 0) {
      const { data: cats } = await supabaseAdmin
        .from("categorias_gasto")
        .select("id, afecta_rentabilidad")
        .in("id", categoriaIds)
      for (const c of cats || []) {
        categoriasMap[c.id] = c.afecta_rentabilidad
      }
    }

    const generados: any[] = []
    const fallidos: Array<{ id: string; concepto: string }> = []

    for (const g of vencidos as any[]) {
      const afectaRent = g.categoria_gasto_id
        ? categoriasMap[g.categoria_gasto_id] ?? true
        : true

      // 1. Tomar el vencimiento ANTES de crear el movimiento: se avanza
      //    proximo_vencimiento solo si sigue valiendo lo que se leyó. Si otro
      //    pedido (doble click, otra pestaña, /caja) ya lo avanzó, no devuelve
      //    filas y el gasto no se genera dos veces. Antes el update iba después
      //    del insert y su error se ignoraba: si fallaba, el gasto quedaba
      //    vencido y cada corrida lo volvía a cargar en caja.
      const next = calcularProximo(g.proximo_vencimiento, g.frecuencia, g.dia_del_mes)
      const { data: tomados, error: tomarError } = await supabaseAdmin
        .from("gastos_recurrentes")
        .update({
          ultimo_generado: g.proximo_vencimiento,
          proximo_vencimiento: next,
        })
        .eq("id", g.id)
        .eq("organization_id", organizationId!)
        .eq("proximo_vencimiento", g.proximo_vencimiento)
        .select("id")

      if (tomarError) {
        console.error("Error avanzando gasto recurrente:", tomarError)
        fallidos.push({ id: g.id, concepto: g.concepto })
        continue
      }
      if (!tomados || tomados.length === 0) continue // ya lo generó otro pedido

      // 2. Insertar movimiento
      const payload = {
        organization_id: organizationId!,
        sesion_caja_id: sesionAbierta?.id || null,
        tipo: "EGRESO",
        monto: g.monto,
        metodo_pago: g.metodo_pago,
        concepto: g.concepto,
        observaciones: `Generado automáticamente desde gasto recurrente${
          g.observaciones ? ` · ${g.observaciones}` : ""
        }`,
        usuario_id: userId!,
        categoria_gasto_id: g.categoria_gasto_id,
        afecta_rentabilidad: afectaRent,
        es_recurrente: true,
        origen: "RECURRENTE",
        sucursal_id: sucursalId,
      }
      let { data: mov, error: insertError } = await supabaseAdmin
        .from("movimientos_caja")
        .insert(payload)
        .select("id")
        .single()
      // Mig 335 sin aplicar: reintentar sin la columna para no perder el gasto.
      if (insertError && esErrorColumnaOrigen(insertError)) {
        ;({ data: mov, error: insertError } = await supabaseAdmin
          .from("movimientos_caja")
          .insert(sinOrigen(payload))
          .select("id")
          .single())
      }

      if (insertError || !mov) {
        console.error("Error insertando movimiento recurrente:", insertError)
        // El movimiento no se creó: devolver el vencimiento a como estaba para
        // que la próxima corrida lo reintente (solo si nadie lo tocó en el medio).
        const { error: revertirError } = await supabaseAdmin
          .from("gastos_recurrentes")
          .update({
            ultimo_generado: g.ultimo_generado ?? null,
            proximo_vencimiento: g.proximo_vencimiento,
          })
          .eq("id", g.id)
          .eq("organization_id", organizationId!)
          .eq("proximo_vencimiento", next)
        if (revertirError) {
          console.error(
            `Gasto recurrente ${g.id}: quedó avanzado a ${next} sin movimiento de caja (vencimiento ${g.proximo_vencimiento}):`,
            revertirError
          )
        }
        fallidos.push({ id: g.id, concepto: g.concepto })
        continue
      }

      generados.push({ id: mov.id, concepto: g.concepto, monto: g.monto })
    }

    return NextResponse.json({
      generados: generados.length,
      movimientos: generados,
      // Gastos vencidos que no se pudieron generar en esta corrida.
      ...(fallidos.length > 0 ? { fallidos } : {}),
    })
  } catch (err) {
    console.error("Error materializando gastos recurrentes:", err)
    return NextResponse.json({ error: "Error al materializar gastos" }, { status: 500 })
  }
}

export function calcularProximo(actual: string, frecuencia: string, diaDelMes: number | null): string {
  const d = new Date(actual + "T00:00:00")
  if (frecuencia === "SEMANAL") {
    d.setDate(d.getDate() + 7)
  } else if (frecuencia === "MENSUAL") {
    // Avanzar de mes sin que el día desborde. `setMonth(+1)` sobre un 31 cae a
    // "Feb 31" → JS lo rueda a marzo y se SALTEA febrero. Se calcula el mes
    // destino y se clampa el día ANTES de asignar (setFullYear atómico).
    const targetIndex = d.getMonth() + 1
    const year = d.getFullYear() + Math.floor(targetIndex / 12)
    const month = ((targetIndex % 12) + 12) % 12
    const lastDay = new Date(year, month + 1, 0).getDate()
    const desiredDay = diaDelMes ?? d.getDate()
    d.setFullYear(year, month, Math.min(desiredDay, lastDay))
  } else if (frecuencia === "ANUAL") {
    d.setFullYear(d.getFullYear() + 1)
  }
  return d.toISOString().split("T")[0]
}

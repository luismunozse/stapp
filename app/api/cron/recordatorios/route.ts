import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { queueNotification } from "@/lib/notifications/queue"
import { notificacionSalio, quedoPendiente } from "@/lib/notifications/send-direct"
import { tocaRecordatorioRetiro, type LogRecordatorio } from "@/lib/notifications/recordatorio-retiro"
import { fetchAllRowsIn } from "@/lib/fetch-all-rows"
import { requireCronAuth } from "@/lib/cron-auth"
import { resolveTerminologia } from "@/lib/terminologia"
import { HORA_RECORDATORIOS_LOCAL, PRESUPUESTO_CRON_MS, enHorarioDeRecordatorios } from "@/lib/cron-config"
import { DEFAULT_TIMEZONE, getZonedParts, todayInTimeZone } from "@/lib/timezone"

// El glob general de vercel.json (app/api/**) deja 30 s; los cron van a 60 s.
export const maxDuration = 60

// Este endpoint puede ser llamado por:
// 1. Vercel Cron Jobs
// 2. Un servicio externo (cron-job.org, etc.)
// 3. Manualmente desde el dashboard
//
// Los cron de Vercel corren SIEMPRE en UTC, así que este endpoint se agenda
// cada hora y decide por organización si le toca enviar: sólo procesa las orgs
// donde ya son las HORA_RECORDATORIOS_LOCAL (o más, hasta el fin del horario)
// en SU zona horaria. Con `?force=1` se saltea el filtro (lo usa la corrida
// manual del superadmin).
//
// Toda Argentina cae en la misma hora y la corrida es secuencial: no entra en
// 60 s. Por eso corta sola al agotar PRESUPUESTO_CRON_MS y la corrida de la
// hora siguiente retoma: lo ya intentado hoy no se repite (hay un log de hoy).
//
// Cuántas veces se le recuerda a una orden: lib/notifications/recordatorio-retiro.ts.

/**
 * Zona horaria usable de la org. `configuracion` valida la tz contra Intl antes
 * de guardarla, pero una fila cargada por migración o a mano podría traer basura,
 * e `Intl` tira RangeError: sin este guard una sola org rota abortaba la corrida
 * completa y ningún taller recibía sus recordatorios.
 */
function resolverZonaHoraria(zonaHoraria: string | null): string {
  if (!zonaHoraria) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zonaHoraria })
    return zonaHoraria
  } catch {
    console.error(`cron recordatorios: zona_horaria invalida "${zonaHoraria}", usando ${DEFAULT_TIMEZONE}`)
    return DEFAULT_TIMEZONE
  }
}

export async function GET(request: Request) {
  const authError = requireCronAuth(request)
  if (authError) return authError

  try {
    const force = new URL(request.url).searchParams.get("force") === "1"
    const ahora = new Date()
    const limite = Date.now() + PRESUPUESTO_CRON_MS
    // Obtener todas las organizaciones con sus configuraciones
    const { data: organizations } = await supabaseAdmin
      .from("organizations")
      .select("id, nombre, nombre_mostrar, slug, dias_recordatorio, notificaciones_email, notificaciones_whatsapp, moneda, zona_horaria, terminologia")
      .eq("activo", true)
      .is("deleted_at", null)

    if (!organizations) {
      return NextResponse.json({
        success: true,
        enviados: 0,
        errores: 0,
        timestamp: new Date().toISOString(),
      })
    }

    let totalEnviados = 0
    let totalPendientes = 0
    let totalSinEnvio = 0
    let totalErrores = 0
    let totalOrgsProcesadas = 0
    let cortadoPorTiempo = false

    for (const org of organizations) {
      if (!org.notificaciones_email && !org.notificaciones_whatsapp) continue

      // Sólo enviar cuando en la zona horaria de la org ya son las 10 de la
      // mañana (o después, para retomar lo que no entró en la corrida de las
      // 10). Sin este filtro, un único disparo a las 10:00 UTC le llega 04:00
      // a un taller en UTC-6.
      const zonaHoraria = resolverZonaHoraria(org.zona_horaria)
      if (!force && !enHorarioDeRecordatorios(getZonedParts(ahora, zonaHoraria).hour)) continue

      if (Date.now() >= limite) {
        cortadoPorTiempo = true
        break
      }

      totalOrgsProcesadas++

      const diasLimite = org.dias_recordatorio || 3
      const fechaLimite = new Date(ahora)
      fechaLimite.setDate(fechaLimite.getDate() - diasLimite)

      // Buscar ordenes REPARADO que llevan mas de X dias sin retirar
      const { data: ordenesParaRecordar } = await supabaseAdmin
        .from("ordenes_servicio")
        .select(`
          id,
          numero_orden,
          dispositivo,
          public_token,
          sucursal_id,
          clientes (id, nombre, email, telefono)
        `)
        .eq("organization_id", org.id)
        .eq("estado", "REPARADO")
        .eq("es_practica", false)
        .lte("fecha_completado", fechaLimite.toISOString()) as {
          data: {
            id: string
            numero_orden: number
            dispositivo: string
            public_token: string | null
            sucursal_id: string | null
            clientes: { id: string; nombre: string; email: string | null; telefono: string | null } | null
          }[] | null
        }

      if (!ordenesParaRecordar || ordenesParaRecordar.length === 0) continue

      // Día calendario de la org (no el del proceso, que en Vercel es UTC): con
      // él se decide "ya se intentó hoy" y el espaciado entre recordatorios.
      const hoy = todayInTimeZone(zonaHoraria, ahora)

      // Todos los recordatorios previos de estas órdenes, en una consulta
      // paginada (antes era un count por orden).
      const logsPorOrden = new Map<string, LogRecordatorio[]>()
      try {
        const logs = await fetchAllRowsIn<LogRecordatorio & { orden_id: string }>(
          "notification_logs",
          "id, orden_id, estado, created_at",
          "orden_id",
          ordenesParaRecordar.map((o) => o.id),
          (q) => q.eq("organization_id", org.id).eq("tipo", "RECORDATORIO_RETIRO")
        )
        for (const log of logs) {
          const lista = logsPorOrden.get(log.orden_id) ?? []
          lista.push(log)
          logsPorOrden.set(log.orden_id, lista)
        }
      } catch (err) {
        // Sin el historial no se sabe a quién ya se le avisó: no se le manda a nadie.
        console.error(`cron recordatorios: no se pudieron leer los logs de la org ${org.id}:`, err)
        totalErrores++
        continue
      }

      for (const orden of ordenesParaRecordar) {
        if (Date.now() >= limite) {
          cortadoPorTiempo = true
          break
        }

        // Tope y espaciado: como mucho 3 por orden, y nunca dos el mismo día.
        if (!tocaRecordatorioRetiro(logsPorOrden.get(orden.id) ?? [], hoy, zonaHoraria)) continue

        // Saltar si cliente no tiene ningun canal de contacto
        if (!orden.clientes?.email && !orden.clientes?.telefono) continue

        try {
          const resultado = await queueNotification({
            organizationId: org.id,
            sucursalId: orden.sucursal_id,
            ordenId: orden.id,
            clienteId: orden.clientes!.id,
            tipo: "RECORDATORIO_RETIRO",
            context: {
              organizationName: org.nombre_mostrar || org.nombre,
              organizationSlug: org.slug,
              moneda: org.moneda || "ARS",
              zonaHoraria: zonaHoraria,
              terminologia: resolveTerminologia((org as any).terminologia ?? null),
              cliente: {
                id: orden.clientes!.id,
                nombre: orden.clientes!.nombre,
                email: orden.clientes!.email,
                telefono: orden.clientes!.telefono ?? "",
              },
              orden: {
                id: orden.id,
                numeroOrden: orden.numero_orden,
                dispositivo: orden.dispositivo,
                estado: "REPARADO",
                publicToken: orden.public_token,
              },
            },
          })
          // Sólo cuenta como enviado lo que salió por algún canal.
          if (quedoPendiente(resultado)) totalPendientes++
          else if (notificacionSalio(resultado)) totalEnviados++
          else totalSinEnvio++
        } catch (err) {
          console.error(`Error recordatorio orden ${orden.id}:`, err)
          totalErrores++
        }
      }

      if (cortadoPorTiempo) break
    }

    return NextResponse.json({
      success: true,
      enviados: totalEnviados,
      // WhatsApp sin conectar: el mensaje quedó armado para que el taller lo mande.
      pendientes: totalPendientes,
      sinEnvio: totalSinEnvio,
      errores: totalErrores,
      orgsProcesadas: totalOrgsProcesadas,
      // true = se acabó el presupuesto de tiempo; la próxima corrida retoma.
      cortadoPorTiempo,
      horaLocalObjetivo: HORA_RECORDATORIOS_LOCAL,
      forzado: force,
      timestamp: ahora.toISOString(),
    })
  } catch (error) {
    console.error("Error en cron de recordatorios:", error)
    return NextResponse.json(
      { error: "Error procesando recordatorios" },
      { status: 500 }
    )
  }
}

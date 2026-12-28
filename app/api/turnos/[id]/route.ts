import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAuth } from "@/lib/auth-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { alcanceDeTurno } from "@/lib/turno-alcance"
import { createAuditLogger } from "@/lib/audit"
import { notifyTurno } from "@/lib/turnos/notifications"
import { despuesDeResponder } from "@/lib/despues-de-responder"

// Mismo contrato que el alta (app/api/turnos/route.ts).
const clienteSnapshotSchema = z.object({
  nombre: z.string().min(1),
  telefono: z.string().min(1),
  email: z.string().email().nullable().optional(),
  direccion: z.string().nullable().optional(),
  dni: z.string().nullable().optional(),
})

// `null` vacía el campo; ausente lo deja como está. El formulario manda `null`
// al borrar un dato en la edición: con `undefined` la clave no viajaba en el
// JSON y el dato viejo quedaba guardado.
const turnoPatchSchema = z.object({
  clienteId: z.string().min(1).nullable().optional(),
  clienteSnapshot: clienteSnapshotSchema.nullable().optional(),
  tecnicoId: z.string().min(1).nullable().optional(),
  inicio: z.string().datetime().optional(),
  fin: z.string().datetime().nullable().optional(),
  direccion: z.string().nullable().optional(),
  tipo: z.enum([
    "visita_diagnostico",
    "reparacion_onsite",
    "retiro",
    "entrega",
    "mantenimiento",
  ]).optional(),
  tipoDispositivo: z.string().nullable().optional(),
  marca: z.string().nullable().optional(),
  modelo: z.string().nullable().optional(),
  numeroSerie: z.string().max(60).nullable().optional(),
  problemaReportado: z.string().nullable().optional(),
  fotosPrevias: z.array(z.string()).nullable().optional(),
  estado: z.enum([
    "agendado",
    "confirmado",
    "en_camino",
    "realizado",
    "cancelado",
    "no_show",
  ]).optional(),
  notas: z.string().nullable().optional(),
})

function respuestaFueraDeAlcance(motivo: "no-encontrado" | "sin-acceso") {
  return motivo === "no-encontrado"
    ? NextResponse.json({ error: "No encontrado" }, { status: 404 })
    : NextResponse.json({ error: "Sin acceso" }, { status: 403 })
}

function formatTurno(t: any) {
  return {
    id: t.id,
    organizationId: t.organization_id,
    sucursalId: t.sucursal_id ?? null,
    clienteId: t.cliente_id,
    clienteSnapshot: t.cliente_snapshot,
    tecnicoId: t.tecnico_id,
    inicio: t.inicio,
    fin: t.fin,
    direccion: t.direccion,
    tipo: t.tipo,
    tipoDispositivo: t.tipo_dispositivo,
    marca: t.marca,
    modelo: t.modelo,
    numeroSerie: t.numero_serie ?? null,
    problemaReportado: t.problema_reportado,
    fotosPrevias: t.fotos_previas || [],
    estado: t.estado,
    ordenId: t.orden_id,
    notas: t.notas,
    createdBy: t.created_by,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    cliente: t.clientes
      ? { id: t.clientes.id, nombre: t.clientes.nombre, telefono: t.clientes.telefono }
      : null,
    tecnico: t.users
      ? { id: t.users.id, nombre: t.users.nombre }
      : null,
    orden: t.ordenes_servicio
      ? {
          id: t.ordenes_servicio.id,
          numeroOrden: t.ordenes_servicio.numero_orden,
          codigoOrden: t.ordenes_servicio.codigo_orden,
        }
      : null,
  }
}

async function fetchTurno(id: string, organizationId: string) {
  return supabaseAdmin
    .from("turnos")
    .select(`
      *,
      clientes (id, nombre, telefono),
      users:tecnico_id (id, nombre),
      ordenes_servicio:orden_id (id, numero_orden, codigo_orden)
    `)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle()
}

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const { id } = await ctx.params
    const { data, error: dbError } = await fetchTurno(id, organizationId!)
    if (dbError) throw dbError

    // Same branch scope as GET /api/turnos for non-admins: a turno of another
    // branch answers like a missing one (lib/turno-alcance.ts).
    const fuera = await alcanceDeTurno(data, {
      role,
      userId,
      sucursalId: session!.user.sucursalId ?? null,
    })
    if (fuera) return respuestaFueraDeAlcance(fuera)

    return NextResponse.json(conTelefonoSegunPermiso(formatTurno(data), await puedeVerTelefonoClientes(role, organizationId!)))
  } catch (err) {
    console.error("Error fetching turno:", err)
    return NextResponse.json({ error: "Error al obtener turno" }, { status: 500 })
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const { id } = await ctx.params
    const body = await request.json()
    const data = turnoPatchSchema.parse(body)

    const { data: actual } = await fetchTurno(id, organizationId!)
    const fuera = await alcanceDeTurno(actual, {
      role,
      userId,
      sucursalId: session!.user.sucursalId ?? null,
    })
    if (fuera) return respuestaFueraDeAlcance(fuera)

    if (role === "TECNICO") {
      // Técnico sólo puede cambiar estado y notas
      const camposPermitidos = new Set(["estado", "notas"])
      for (const k of Object.keys(data)) {
        if (!camposPermitidos.has(k)) {
          return NextResponse.json(
            { error: `Técnico no puede modificar '${k}'` },
            { status: 403 },
          )
        }
      }
    }

    // Estado state machine
    const TERMINAL_ESTADOS = new Set(["cancelado", "no_show"])
    const ALLOWED_TRANSITIONS: Record<string, Set<string>> = {
      agendado:       new Set(["confirmado", "en_camino", "realizado", "cancelado", "no_show"]),
      confirmado:     new Set(["en_camino", "realizado", "cancelado", "no_show"]),
      en_camino:      new Set(["realizado", "cancelado", "no_show"]),
      realizado:      new Set(["cancelado"]),
      cancelado:      new Set(),
      no_show:        new Set(),
      orden_generada: new Set(),
    }

    if (data.estado) {
      const currentEstado = actual.estado as string
      const allowed = ALLOWED_TRANSITIONS[currentEstado] ?? new Set()
      if (!allowed.has(data.estado)) {
        if (TERMINAL_ESTADOS.has(currentEstado)) {
          return NextResponse.json(
            { error: `El turno está en estado '${currentEstado}' y no puede cambiar de estado` },
            { status: 400 },
          )
        }
        if (currentEstado === "orden_generada") {
          return NextResponse.json(
            { error: "Turno ya tiene orden generada; no se puede cambiar estado" },
            { status: 400 },
          )
        }
        return NextResponse.json(
          { error: `Transición de estado inválida: ${currentEstado} → ${data.estado}` },
          { status: 400 },
        )
      }
    }

    if (data.tecnicoId !== undefined && data.tecnicoId !== null) {
      const { data: tecnicoCheck } = await supabaseAdmin
        .from("users")
        .select("id")
        .eq("id", data.tecnicoId)
        .eq("organization_id", organizationId!)
        .in("rol", ["TECNICO", "ADMIN"])
        .is("deleted_at", null)
        .maybeSingle()
      if (!tecnicoCheck) {
        return NextResponse.json({ error: "Técnico inválido" }, { status: 400 })
      }
    }

    if (data.clienteId !== undefined && data.clienteId !== null) {
      const { data: clienteCheck } = await supabaseAdmin
        .from("clientes")
        .select("id")
        .eq("id", data.clienteId)
        .eq("organization_id", organizationId!)
        .maybeSingle()
      if (!clienteCheck) {
        return NextResponse.json({ error: "Cliente inválido" }, { status: 400 })
      }
    }

    // El cliente sin registrar (snapshot) se puede corregir o reemplazar por
    // uno registrado. Lo que el formulario no edita (dirección, DNI) se conserva.
    const clienteSnapshot =
      data.clienteSnapshot === undefined
        ? undefined
        : data.clienteSnapshot === null
          ? null
          : { ...(actual.cliente_snapshot || {}), ...data.clienteSnapshot }

    // Un turno siempre tiene a quién atender: cliente registrado o snapshot.
    const clienteFinal = data.clienteId !== undefined ? data.clienteId : actual.cliente_id
    const snapshotFinal = clienteSnapshot !== undefined ? clienteSnapshot : actual.cliente_snapshot
    if (!clienteFinal && !snapshotFinal) {
      return NextResponse.json({ error: "Debe indicar clienteId o clienteSnapshot" }, { status: 400 })
    }

    const update: Record<string, any> = {}
    if (data.clienteId !== undefined) update.cliente_id = data.clienteId
    if (clienteSnapshot !== undefined) update.cliente_snapshot = clienteSnapshot
    if (data.tecnicoId !== undefined) update.tecnico_id = data.tecnicoId
    if (data.inicio !== undefined) update.inicio = data.inicio
    if (data.fin !== undefined) update.fin = data.fin
    if (data.direccion !== undefined) update.direccion = data.direccion
    if (data.tipo !== undefined) update.tipo = data.tipo
    if (data.tipoDispositivo !== undefined) update.tipo_dispositivo = data.tipoDispositivo
    if (data.marca !== undefined) update.marca = data.marca
    if (data.modelo !== undefined) update.modelo = data.modelo
    if (data.numeroSerie !== undefined) update.numero_serie = data.numeroSerie?.trim() || null
    if (data.problemaReportado !== undefined) update.problema_reportado = data.problemaReportado
    if (data.fotosPrevias !== undefined) update.fotos_previas = data.fotosPrevias ?? []
    if (data.estado !== undefined) update.estado = data.estado
    if (data.notas !== undefined) update.notas = data.notas

    const { data: turno, error: dbError } = await supabaseAdmin
      .from("turnos")
      .update(update)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .select(`
        *,
        clientes (id, nombre, telefono),
        users:tecnico_id (id, nombre),
        ordenes_servicio:orden_id (id, numero_orden, codigo_orden)
      `)
      .single()

    // Exclusión por horario del técnico (migración 255), igual que en el alta.
    if (dbError?.code === "23P01") {
      return NextResponse.json({ error: "El técnico ya tiene un turno en ese horario" }, { status: 409 })
    }
    if (dbError) throw dbError

    const audit = createAuditLogger(organizationId!, userId!, request)
    await audit.update("turnos", id, actual, turno)

    // Notificaciones automáticas según cambios relevantes
    const cambioInicio = data.inicio !== undefined && actual.inicio !== turno.inicio
    const cambioEstadoCancelado = data.estado === "cancelado" && actual.estado !== "cancelado"
    const cambioEstadoEnCamino = data.estado === "en_camino" && actual.estado !== "en_camino"
    if (cambioInicio) {
      despuesDeResponder(notifyTurno(id, "reprogramado").catch((e) => console.error("notif reprog:", e)))
    } else if (cambioEstadoCancelado) {
      despuesDeResponder(notifyTurno(id, "cancelado").catch((e) => console.error("notif cancel:", e)))
    } else if (cambioEstadoEnCamino) {
      despuesDeResponder(notifyTurno(id, "tecnico_en_camino").catch((e) => console.error("notif camino:", e)))
    }

    return NextResponse.json(conTelefonoSegunPermiso(formatTurno(turno), await puedeVerTelefonoClientes(role, organizationId!)))
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error updating turno:", err)
    return NextResponse.json({ error: "Error al actualizar turno" }, { status: 500 })
  }
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error
    if (role === "TECNICO") {
      return NextResponse.json({ error: "Sin permiso" }, { status: 403 })
    }

    const { id } = await ctx.params
    const { data: actual } = await fetchTurno(id, organizationId!)
    const fuera = await alcanceDeTurno(actual, {
      role,
      userId,
      sucursalId: session!.user.sucursalId ?? null,
    })
    if (fuera) return respuestaFueraDeAlcance(fuera)

    if (actual.orden_id) {
      return NextResponse.json(
        { error: "Turno tiene orden generada; cancele en lugar de eliminar" },
        { status: 400 },
      )
    }

    const { error: dbError } = await supabaseAdmin
      .from("turnos")
      .delete()
      .eq("id", id)
      .eq("organization_id", organizationId!)

    if (dbError) throw dbError

    const audit = createAuditLogger(organizationId!, userId!, request)
    await audit.delete("turnos", id, actual)

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error("Error deleting turno:", err)
    return NextResponse.json({ error: "Error al eliminar turno" }, { status: 500 })
  }
}

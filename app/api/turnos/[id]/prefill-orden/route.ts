import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/auth-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { alcanceDeTurno } from "@/lib/turno-alcance"

// Devuelve los datos necesarios para pre-llenar el form de creación de orden
// a partir de un turno. Si el turno tiene cliente_snapshot (cliente nuevo no
// registrado), también lo expone para que la UI ofrezca crear cliente primero.
export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const { id } = await ctx.params

    const { data: turno, error: dbError } = await supabaseAdmin
      .from("turnos")
      .select(`
        id, estado, orden_id, sucursal_id,
        cliente_id, cliente_snapshot,
        tecnico_id, inicio, fin, direccion,
        tipo, tipo_dispositivo, marca, modelo, numero_serie,
        problema_reportado, fotos_previas, notas,
        clientes (id, nombre, telefono, email, direccion, dni, tipo_precio, descuento_pct)
      `)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .maybeSingle()

    if (dbError) throw dbError
    // Antes de decir nada del turno (ni que ya tiene orden): sucursal y dueño.
    const fuera = await alcanceDeTurno(turno, {
      role,
      userId,
      sucursalId: session!.user.sucursalId ?? null,
    })
    if (fuera === "no-encontrado" || !turno) {
      return NextResponse.json({ error: "Turno no encontrado" }, { status: 404 })
    }
    if (fuera) return NextResponse.json({ error: "Sin acceso" }, { status: 403 })
    if (turno.orden_id) {
      return NextResponse.json(
        { error: "Turno ya tiene orden generada", ordenId: turno.orden_id },
        { status: 409 },
      )
    }
    const cliente = (turno as any).clientes
    const snap = (turno as any).cliente_snapshot

    return NextResponse.json(conTelefonoSegunPermiso({
      turnoId: turno.id,
      requiereCrearCliente: !turno.cliente_id && !!snap,
      cliente: cliente
        ? {
            id: cliente.id,
            nombre: cliente.nombre,
            telefono: cliente.telefono,
            email: cliente.email,
            direccion: cliente.direccion,
            dni: cliente.dni,
            tipoPrecio: cliente.tipo_precio,
            descuentoPct: cliente.descuento_pct == null ? null : Number(cliente.descuento_pct),
          }
        : null,
      clienteSnapshot: snap || null,
      orden: {
        clienteId: turno.cliente_id,
        tecnicoId: turno.tecnico_id,
        tipoDispositivo: turno.tipo_dispositivo,
        dispositivo: [turno.marca, turno.modelo].filter(Boolean).join(" ") || null,
        marca: turno.marca,
        imei: (turno as any).numero_serie || null,
        problemaReportado: turno.problema_reportado,
        observaciones: turno.notas,
        telefonoContacto: cliente?.telefono || snap?.telefono || null,
        fechaPrometida: turno.fin || turno.inicio,
        fotosPrevias: turno.fotos_previas || [],
      },
    }, await puedeVerTelefonoClientes(role, organizationId!)))
  } catch (err) {
    console.error("Error fetching prefill-orden:", err)
    return NextResponse.json({ error: "Error al obtener datos" }, { status: 500 })
  }
}

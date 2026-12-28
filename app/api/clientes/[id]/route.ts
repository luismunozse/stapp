import { NextResponse } from "next/server"
import { requireAdmin, requireAuth, puedeVerDeudaClientes } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { formatCliente } from "@/lib/db-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { avisoTelefonoRepetido, mismoTelefono } from "@/lib/clientes/buscar-telefono-repetido"
import { aplicarAlcanceOrdenes, resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { z } from "zod"

/** Tablas cuyo registro con este cliente_id cuenta como historial e impide borrarlo. */
const TABLAS_HISTORIAL_CLIENTE = [
  "ordenes_servicio",
  "recepciones",
  "cuenta_corriente",
  "ventas",
  "cotizaciones",
] as const

const clienteSchema = z.object({
  nombre: z.string().min(1).max(200, "El nombre no puede exceder 200 caracteres").optional(),
  telefono: z.string().min(1).optional(),
  email: z.string().email().optional().or(z.literal("")),
  direccion: z.string().optional(),
  dni: z.string().optional(),
  tipoCliente: z.enum(["INDIVIDUAL", "EMPRESA"]).optional(),
  razonSocial: z.string().optional(),
  cuit: z.string().optional(),
  aceptaWhatsapp: z.boolean().optional(),
  tipoPrecio: z.enum(["MINORISTA", "MAYORISTA"]).optional(),
  descuentoPct: z.number().min(0, "El descuento debe estar entre 0 y 100").max(100, "El descuento debe estar entre 0 y 100").nullable().optional(),
  // La persona ya vio el aviso de teléfono repetido y eligió seguir.
  permitirTelefonoRepetido: z.boolean().optional(),
})

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    const { id } = await params

    // Clients are org-wide; the orders embedded in the record are not.
    const alcance = await resolverAlcanceOrdenesPorId({
      role,
      userId,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    const query = supabaseAdmin
      .from("clientes")
      .select(`
        *,
        ordenes_servicio (
          id,
          numero_orden,
          dispositivo,
          estado,
          fecha_ingreso
        ),
        sectores_cliente (
          id,
          nombre,
          contacto_nombre,
          contacto_telefono,
          contacto_email,
          activo
        )
      `)
      .eq("id", id)
      .eq("organization_id", organizationId!)

    const { data: cliente, error: dbError } = await aplicarAlcanceOrdenes(query, alcance, {
      referencedTable: "ordenes_servicio",
    }).single()

    if (dbError || !cliente) {
      return NextResponse.json(
        { error: "Cliente no encontrado" },
        { status: 404 }
      )
    }

    // Formatear respuesta con órdenes y sectores
    // Sin permiso de deuda, un saldo negativo (fiado que debe) se informa como 0; el saldo
    // a favor sigue visible porque se usa para cobrar con cuenta corriente.
    const verDeuda = await puedeVerDeudaClientes(role, organizationId!)
    const verTelefono = await puedeVerTelefonoClientes(role, organizationId!)
    const base = formatCliente(cliente)
    const clienteFormatted = conTelefonoSegunPermiso({
      ...base,
      ...(!verDeuda && { saldoCuenta: Math.max(base?.saldoCuenta ?? 0, 0) }),
      deudaOculta: !verDeuda,
      telefonoOculto: !verTelefono,
      sectores: cliente.sectores_cliente
        ?.filter((s: any) => s.activo)
        .map((s: any) => ({
          id: s.id,
          clienteId: id,
          nombre: s.nombre,
          contactoNombre: s.contacto_nombre,
          contactoTelefono: s.contacto_telefono,
          contactoEmail: s.contacto_email,
          activo: s.activo,
        })) || [],
      ordenes: cliente.ordenes_servicio
        ?.sort((a: any, b: any) =>
          new Date(b.fecha_ingreso).getTime() - new Date(a.fecha_ingreso).getTime()
        )
        .slice(0, 10)
        .map((o: any) => ({
          id: o.id,
          numeroOrden: o.numero_orden,
          dispositivo: o.dispositivo,
          estado: o.estado,
          fechaIngreso: o.fecha_ingreso,
        })),
    }, verTelefono)

    return NextResponse.json(clienteFormatted)
  } catch (error) {
    console.error("Error fetching cliente:", error)
    return NextResponse.json(
      { error: "Error al obtener cliente" },
      { status: 500 }
    )
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error

    const { id } = await params
    const body = await request.json()
    const data = clienteSchema.parse(body)

    // Mismo gate que POST /api/clientes (ver design ADR-7): el precio
    // mayorista solo lo define un ADMIN, se rechaza fuerte, nunca se
    // aplica parcial en silencio.
    if ((data.tipoPrecio !== undefined || data.descuentoPct !== undefined) && role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo un administrador puede definir el precio del cliente" },
        { status: 403 }
      )
    }

    if (data.tipoPrecio === "MAYORISTA" && (data.descuentoPct === undefined || data.descuentoPct === null)) {
      return NextResponse.json(
        { error: "Definí un descuento para un cliente mayorista" },
        { status: 400 }
      )
    }

    // Verificar que el cliente pertenece a la organización
    const { data: existingCliente, error: fetchError } = await supabaseAdmin
      .from("clientes")
      .select("id, telefono")
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .single()

    if (fetchError || !existingCliente) {
      return NextResponse.json(
        { error: "Cliente no encontrado" },
        { status: 404 }
      )
    }

    // Preparar datos
    const updateData: Record<string, any> = {}
    if (data.nombre !== undefined) updateData.nombre = data.nombre
    // Quien no ve el teléfono tampoco lo cambia (416): el formulario le llega sin el dato, y
    // aceptar lo que mande pisaría el número real con uno a ciegas.
    const verTelefono = await puedeVerTelefonoClientes(role, organizationId!)
    if (data.telefono !== undefined && verTelefono) {
      // Solo si el número cambia: la ficha de quien ya comparte teléfono se
      // edita sin volver a preguntar.
      if (!data.permitirTelefonoRepetido && !mismoTelefono(data.telefono, existingCliente.telefono)) {
        const aviso = await avisoTelefonoRepetido({
          organizationId: organizationId!,
          telefono: data.telefono,
          verTelefono,
          excluirId: id,
        })
        if (aviso) return aviso
      }
      updateData.telefono = data.telefono
    }
    if (data.email !== undefined) updateData.email = data.email === "" ? null : data.email
    if (data.direccion !== undefined) updateData.direccion = data.direccion
    if (data.dni !== undefined) updateData.dni = data.dni
    if (data.tipoCliente !== undefined) updateData.tipo_cliente = data.tipoCliente
    if (data.razonSocial !== undefined) updateData.razon_social = data.razonSocial || null
    if (data.cuit !== undefined) updateData.cuit = data.cuit || null
    if (data.aceptaWhatsapp !== undefined) updateData.acepta_whatsapp = data.aceptaWhatsapp
    // Flip a MINORISTA anula el % en el mismo update (REQ-5.2) — no queda un
    // descuento fantasma guardado detrás de un tier que ya no lo usa.
    if (data.tipoPrecio !== undefined) {
      updateData.tipo_precio = data.tipoPrecio
      updateData.descuento_pct = data.tipoPrecio === "MAYORISTA" ? (data.descuentoPct ?? null) : null
    }

    const { data: cliente, error: updateError } = await supabaseAdmin
      .from("clientes")
      .update(updateData)
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .select()
      .single()

    if (updateError) {
      // Dato unico repetido (el telefono, hasta que se aplique la migracion 468): es un
      // error del operador, no del servidor.
      if (updateError.code === "23505") {
        const esTelefono = `${updateError.message ?? ""} ${updateError.details ?? ""}`.includes("telefono")
        return NextResponse.json(
          { error: esTelefono ? "Ya existe un cliente con ese teléfono" : "Ya existe otro cliente con esos datos" },
          { status: 409 }
        )
      }
      throw updateError
    }

    return NextResponse.json({
      ...conTelefonoSegunPermiso(formatCliente(cliente), verTelefono),
      telefonoOculto: !verTelefono,
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error updating cliente:", error)
    return NextResponse.json(
      { error: "Error al actualizar cliente" },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Borrar un cliente es una operación de administración: solo ADMIN.
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const { id } = await params

    // Verificar que el cliente pertenece a la organización
    const { data: existingCliente, error: fetchError } = await supabaseAdmin
      .from("clientes")
      .select("id")
      .eq("id", id)
      .eq("organization_id", organizationId!)
      .single()

    if (fetchError || !existingCliente) {
      return NextResponse.json(
        { error: "Cliente no encontrado" },
        { status: 404 }
      )
    }

    // Solo se borran clientes sin movimientos. Órdenes, cuenta corriente y
    // recepciones ya no cascadean (migración 396: el DELETE fallaría con 23503),
    // y ventas/cotizaciones quedarían con el cliente en NULL. Se chequea antes
    // para responder 409 con un mensaje claro.
    const historial = await Promise.all(
      TABLAS_HISTORIAL_CLIENTE.map((tabla) =>
        supabaseAdmin
          .from(tabla)
          .select("id", { count: "exact", head: true })
          .eq("cliente_id", id)
          .eq("organization_id", organizationId!)
      )
    )
    const fallo = historial.find((r) => r.error)
    if (fallo) throw fallo.error
    if (historial.some((r) => (r.count ?? 0) > 0)) {
      return NextResponse.json(
        {
          error:
            "No se puede eliminar un cliente con historial (órdenes, ventas, presupuestos o cuenta corriente).",
        },
        { status: 409 }
      )
    }

    const { error: deleteError } = await supabaseAdmin
      .from("clientes")
      .delete()
      .eq("id", id)
      .eq("organization_id", organizationId!)

    if (deleteError) {
      throw deleteError
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting cliente:", error)
    return NextResponse.json(
      { error: "Error al eliminar cliente" },
      { status: 500 }
    )
  }
}

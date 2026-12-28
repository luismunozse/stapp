import { NextResponse } from "next/server"
import { requireAuth, puedeVerDeudaClientes } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { formatCliente } from "@/lib/db-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { enforcePlanLimit, isPlanLimitError, planLimitErrorResponse } from "@/lib/plan-limits"
import { conIdempotenciaDeAlta } from "@/lib/idempotencia-alta"
import { avisoTelefonoRepetido } from "@/lib/clientes/buscar-telefono-repetido"
import { traerTodasOFallar } from "@/lib/supabase-paginar"
import { escapeOrIlikeTerm } from "@/lib/pg-search"
import { dayRangeUtc } from "@/lib/timezone"
import { zonaHorariaDeOrganizacion } from "@/lib/notas-credito/listado"
import { z } from "zod"

const clienteSchema = z.object({
  nombre: z.string().min(1, "El nombre es requerido").max(200, "El nombre no puede exceder 200 caracteres"),
  telefono: z.string().min(1, "El teléfono es requerido"),
  email: z.string().email().optional().or(z.literal("")),
  direccion: z.string().optional(),
  dni: z.string().optional(),
  tipoCliente: z.enum(["INDIVIDUAL", "EMPRESA"]).optional().default("INDIVIDUAL"),
  razonSocial: z.string().optional(),
  cuit: z.string().optional(),
  aceptaWhatsapp: z.boolean().optional(),
  tipoPrecio: z.enum(["MINORISTA", "MAYORISTA"]).optional(),
  descuentoPct: z.number().min(0, "El descuento debe estar entre 0 y 100").max(100, "El descuento debe estar entre 0 y 100").nullable().optional(),
  // Una clave por envío: los reintentos de la cola offline reciben el cliente
  // ya creado (ver lib/idempotencia-alta.ts).
  idempotencyKey: z.string().max(100).nullable().optional(),
  // La persona ya vio el aviso de teléfono repetido y eligió seguir.
  permitirTelefonoRepetido: z.boolean().optional(),
})

export async function GET(request: Request) {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error
    // Un TECNICO sin el permiso de la org no ve la deuda: ni la columna, ni el total,
    // ni puede filtrar u ordenar por ella (ordenar también la revelaría).
    const verDeuda = await puedeVerDeudaClientes(role, organizationId!)
    // Lo mismo con el teléfono (416): ni el dato, ni ordenar, ni buscar por él.
    const verTelefono = await puedeVerTelefonoClientes(role, organizationId!)

    const { searchParams } = new URL(request.url)
    // Una coma o un paréntesis ("Pérez, Juan") rompían el .or() y la búsqueda daba error.
    const search = escapeOrIlikeTerm(searchParams.get("search") || "")
    const tipoCliente = searchParams.get("tipoCliente") || ""
    const conDeuda = verDeuda && searchParams.get("conDeuda") === "true"
    const esFecha = (valor: string | null): valor is string => /^\d{4}-\d{2}-\d{2}$/.test(valor ?? "")
    const fechaDesde = searchParams.get("fechaDesde")
    const fechaHasta = searchParams.get("fechaHasta")
    // Días calendario de la organización, no de UTC. La zona se lee solo si hace falta.
    const zonaHoraria = esFecha(fechaDesde) || esFecha(fechaHasta)
      ? await zonaHorariaDeOrganizacion(organizationId!)
      : undefined
    const altaDesde = esFecha(fechaDesde) ? dayRangeUtc(fechaDesde, zonaHoraria).desde : null
    const altaHasta = esFecha(fechaHasta) ? dayRangeUtc(fechaHasta, zonaHoraria).hasta : null
    const aceptaWhatsappParam = searchParams.get("aceptaWhatsapp")

    const page = parseInt(searchParams.get("page") || "1")
    const limit = Math.min(parseInt(searchParams.get("limit") || "20"), 100)
    const offset = (page - 1) * limit

    const sortByParam = searchParams.get("sortBy") || "createdAt"
    const sortMap: Record<string, string> = {
      createdAt: "created_at",
      nombre: "nombre",
      ...(verTelefono && { telefono: "telefono" }),
      email: "email",
      ...(verDeuda && { deudaPendiente: "deuda_pendiente" }),
      ordenes: "ordenes_count",
      ultimaVisita: "ultima_visita",
    }
    const sortBy = sortMap[sortByParam] || "created_at"
    const sortOrder = searchParams.get("sortOrder") === "asc"

    // Helper para aplicar los mismos filtros a cualquier builder sobre la vista
    const applyFilters = (q: any) => {
      let query = q.eq("organization_id", organizationId!)
      if (search) {
        query = query.or(
          verTelefono
            ? `nombre.ilike.%${search}%,telefono.ilike.%${search}%,dni.ilike.%${search}%,email.ilike.%${search}%,sectores_texto.ilike.%${search}%`
            : `nombre.ilike.%${search}%,dni.ilike.%${search}%,email.ilike.%${search}%,sectores_texto.ilike.%${search}%`
        )
      }
      if (tipoCliente) query = query.eq("tipo_cliente", tipoCliente)
      if (conDeuda) query = query.gt("deuda_pendiente", 0)
      if (altaDesde) query = query.gte("created_at", altaDesde)
      if (altaHasta) query = query.lte("created_at", altaHasta)
      if (aceptaWhatsappParam === "true") query = query.eq("acepta_whatsapp", true)
      if (aceptaWhatsappParam === "false") query = query.eq("acepta_whatsapp", false)
      return query
    }

    // Listado paginado
    const listQuery = applyFilters(
      supabaseAdmin.from("v_clientes_resumen").select("*", { count: "exact" })
    )
      .order(sortBy, { ascending: sortOrder })
      .range(offset, offset + limit - 1)

    const { data: clientes, error: dbError, count } = await listQuery
    if (dbError) throw dbError

    // Total adeudado del set filtrado (sin paginar)
    let totalDeuda = 0
    if (verDeuda) try {
      const deudaRows = await traerTodasOFallar(() =>
        applyFilters(supabaseAdmin.from("v_clientes_resumen").select("deuda_pendiente")).order("id")
      )
      totalDeuda = deudaRows.reduce(
        (acc: number, r: any) => acc + parseFloat(r.deuda_pendiente || "0"),
        0
      )
    } catch (e) {
      console.error("Error calculando totalDeuda:", e)
    }

    return NextResponse.json({
      data: (clientes || []).map((c: any) => ({
        ...conTelefonoSegunPermiso(formatCliente(c), verTelefono),
        deudaPendiente: verDeuda ? parseFloat(c.deuda_pendiente || "0") : null,
        saldoCuenta: verDeuda ? parseFloat(c.saldo_cuenta || "0") : Math.max(parseFloat(c.saldo_cuenta || "0"), 0),
        ordenesCount: c.ordenes_count ?? 0,
        ultimaVisita: c.ultima_visita ?? null,
      })),
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
      totalDeuda: verDeuda ? totalDeuda : null,
      deudaOculta: !verDeuda,
      telefonoOculto: !verTelefono,
    }, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    })
  } catch (error) {
    console.error("Error fetching clientes:", error)
    return NextResponse.json(
      { error: "Error al obtener clientes" },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth()
    if (auth.error) return auth.error

    const body = await request.json()
    // Antes que el límite del plan: un reintento de un cliente que ya se creó
    // tiene que recibir ese cliente, no un rechazo ni un "teléfono duplicado".
    return await conIdempotenciaDeAlta(
      {
        organizationId: auth.organizationId!,
        ambito: "cliente",
        idempotencyKey: body?.idempotencyKey,
        resumen: (cliente) => ({ id: cliente?.id }),
      },
      () => crearCliente(auth, body)
    )
  } catch (error) {
    console.error("Error creating cliente:", error)
    return NextResponse.json(
      { error: "Error al crear cliente" },
      { status: 500 }
    )
  }
}

async function crearCliente(
  auth: Awaited<ReturnType<typeof requireAuth>>,
  body: unknown
): Promise<Response> {
  try {
    const { organizationId, role } = auth

    // Verificar límite de clientes del plan
    const limitError = await enforcePlanLimit(organizationId!, "clientes")
    if (limitError) return limitError

    const data = clienteSchema.parse(body)

    // El precio mayorista es una regla de negocio persistente y sensible en
    // plata (cada orden futura de ese cliente la hereda) — solo ADMIN puede
    // definirla. Se rechaza fuerte (403), nunca se aplica parcial en
    // silencio (ver design ADR-7).
    if ((data.tipoPrecio !== undefined || data.descuentoPct !== undefined) && role !== "ADMIN") {
      return NextResponse.json(
        { error: "Solo un administrador puede definir el precio del cliente" },
        { status: 403 }
      )
    }

    // Un cliente MAYORISTA sin % es un estado inválido (el badge quedaría sin
    // magnitud) — usar descuentoPct: 0 si la intención es "cuenta mayorista,
    // sin descuento activo por ahora".
    if (data.tipoPrecio === "MAYORISTA" && (data.descuentoPct === undefined || data.descuentoPct === null)) {
      return NextResponse.json(
        { error: "Definí un descuento para un cliente mayorista" },
        { status: 400 }
      )
    }

    const verTelefono = await puedeVerTelefonoClientes(role, organizationId!)
    if (!data.permitirTelefonoRepetido) {
      const aviso = await avisoTelefonoRepetido({
        organizationId: organizationId!,
        telefono: data.telefono,
        verTelefono,
      })
      if (aviso) return aviso
    }

    const insertPayload: Record<string, any> = {
      nombre: data.nombre,
      telefono: data.telefono,
      email: data.email || null,
      direccion: data.direccion || null,
      dni: data.dni || null,
      tipo_cliente: data.tipoCliente || "INDIVIDUAL",
      razon_social: data.razonSocial || null,
      cuit: data.cuit || null,
      organization_id: organizationId!,
      acepta_whatsapp: data.aceptaWhatsapp ?? true,
    }
    // Solo se tocan estas columnas si el request las trajo — un MINORISTA
    // nunca guarda un % (coerción silenciosa, ver spec REQ-5.2).
    if (data.tipoPrecio !== undefined) {
      insertPayload.tipo_precio = data.tipoPrecio
      insertPayload.descuento_pct = data.tipoPrecio === "MAYORISTA" ? (data.descuentoPct ?? null) : null
    }

    const { data: cliente, error: dbError } = await supabaseAdmin
      .from("clientes")
      .insert(insertPayload)
      .select()
      .single()

    if (dbError) {
      // Solo hasta que se aplique la migración 468, que saca la unicidad.
      if (dbError.code === "23505") {
        return NextResponse.json(
          { error: "Ya existe un cliente con ese teléfono" },
          { status: 400 }
        )
      }
      // Trigger atomico de limite (race condition)
      if (isPlanLimitError(dbError)) {
        return planLimitErrorResponse(dbError)
      }
      throw dbError
    }

    // Quien lo dio de alta acaba de tipear el teléfono, pero la respuesta sigue la misma regla
    // que el resto: así la pantalla no depende de por dónde llegó el cliente.
    return NextResponse.json(
      { ...conTelefonoSegunPermiso(formatCliente(cliente), verTelefono), telefonoOculto: !verTelefono },
      { status: 201 }
    )
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error creating cliente:", error)
    return NextResponse.json(
      { error: "Error al crear cliente" },
      { status: 500 }
    )
  }
}

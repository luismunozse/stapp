import { NextResponse } from "next/server"
import { requireAuth, requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { APP_VERSION } from "@/lib/changelog"
import { isSuperadminEmail } from "@/lib/auth-tokens"
import { sucursalParaEscritura, assertSucursalEnOrg } from "@/lib/sucursal"
import { sucursalParaListaPersonal } from "@/lib/sucursal-personal"
import { enforcePlanLimit, isPlanLimitError, planLimitErrorResponse } from "@/lib/plan-limits"
import { ESTADOS_ACTIVOS, ESTADOS_COMPLETADOS } from "@/lib/order-states"
import bcrypt from "bcryptjs"

export async function GET(request: Request) {
  try {
    const { error, organizationId, role, session } = await requireAuth()
    if (error) return error

    // `?sucursalId=` scopes the list to one branch (BM-4); without it the request's
    // own scope applies. `?alcance=escritura` is what the order form sends: the branch
    // the order will be created in. See sucursalParaListaPersonal for who may ask for what.
    const { searchParams } = new URL(request.url)
    const sucursalId = await sucursalParaListaPersonal({
      role,
      userSucursalId: session!.user.sucursalId ?? null,
      organizationId: organizationId!,
      sucursalSolicitada: searchParams.get("sucursalId"),
      alcance: searchParams.get("alcance") === "escritura" ? "escritura" : "lectura",
    })

    let query = supabaseAdmin
      .from("users")
      .select(`
        id,
        nombre,
        email,
        telefono,
        activo,
        especialidades,
        avatar_url,
        fecha_ingreso_tecnico,
        porcentaje_comision,
        porcentaje_comision_recepcion,
        costo_hora,
        sucursal_id,
        ordenes_servicio:ordenes_servicio!tecnico_id (
          id,
          estado
        )
      `)
      .eq("rol", "TECNICO")
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .order("activo", { ascending: false })
      .order("nombre", { ascending: true })
    if (sucursalId) query = query.eq("sucursal_id", sucursalId)

    const { data: tecnicos, error: dbError } = await query

    if (dbError) {
      throw dbError
    }

    const tecnicosConStats = tecnicos?.map((tecnico) => {
      const ordenes = tecnico.ordenes_servicio || []
      const ordenesActivas = ordenes.filter(
        (o: any) => ESTADOS_ACTIVOS.includes(o.estado)
      ).length
      const ordenesCompletadas = ordenes.filter(
        (o: any) => ESTADOS_COMPLETADOS.includes(o.estado)
      ).length

      return {
        id: tecnico.id,
        nombre: tecnico.nombre,
        email: tecnico.email,
        telefono: tecnico.telefono ?? null,
        activo: tecnico.activo !== false,
        especialidades: tecnico.especialidades ?? [],
        avatarUrl: tecnico.avatar_url ?? null,
        fechaIngresoTecnico: tecnico.fecha_ingreso_tecnico ?? null,
        porcentajeComision: Number(tecnico.porcentaje_comision ?? 0),
        // The reception rate and the hourly cost are admin-only: for other roles the properties are absent.
        ...(role === "ADMIN"
          ? {
              costoHora: Number(tecnico.costo_hora ?? 0),
              porcentajeComisionRecepcion:
                tecnico.porcentaje_comision_recepcion == null ? null : Number(tecnico.porcentaje_comision_recepcion),
            }
          : {}),
        sucursalId: tecnico.sucursal_id ?? null,
        ordenesActivas,
        ordenesCompletadas,
      }
    })

    return NextResponse.json(tecnicosConStats, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    })
  } catch (error) {
    console.error("Error fetching tecnicos:", error)
    return NextResponse.json(
      { error: "Error al obtener técnicos" },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const { error, organizationId, role, session } = await requireAdmin()
    if (error) return error

    // El nuevo técnico se asigna a la sucursal activa del admin (principal por defecto).
    let sucursalId = await sucursalParaEscritura({
      role,
      organizationId: organizationId!,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    // Verificar límite de técnicos del plan
    const limitError = await enforcePlanLimit(organizationId!, "tecnicos")
    if (limitError) return limitError

    const body = await request.json()
    const {
      nombre,
      email: rawEmail,
      password,
      porcentajeComision,
      porcentajeComisionRecepcion,
      costoHora,
      telefono,
      especialidades,
      fechaIngresoTecnico,
    } = body
    // Los logins buscan el email en minúsculas (PostgREST `.eq` es
    // case-sensitive). Guardarlo tal cual lo tipeó el admin dejaba al técnico
    // sin poder entrar con Google ni con password si usaba mayúsculas.
    const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : rawEmail

    // An explicit branch is a request, not a hint: if it is not an active branch of
    // the org it is rejected instead of silently falling back to the principal. The
    // principal stays the fallback only when the body names no branch at all.
    const bodySucursalId = (body?.sucursalId ?? null) as string | null
    if (bodySucursalId) {
      if (!(await assertSucursalEnOrg(bodySucursalId, organizationId!, { soloActiva: true }))) {
        return NextResponse.json(
          { error: "La sucursal elegida no existe o está inactiva." },
          { status: 400 }
        )
      }
      sucursalId = bodySucursalId
    }

    if (!sucursalId) {
      return NextResponse.json(
        { error: "La organización no tiene sucursal principal" },
        { status: 400 }
      )
    }

    if (!nombre || !email || !password) {
      return NextResponse.json(
        { error: "Nombre, email y contraseña son requeridos" },
        { status: 400 }
      )
    }

    if (typeof password !== "string" || password.length < 8) {
      return NextResponse.json(
        { error: "La contraseña debe tener al menos 8 caracteres" },
        { status: 400 }
      )
    }

    const porcentajeNum = Number(porcentajeComision ?? 0)
    if (!Number.isFinite(porcentajeNum) || porcentajeNum < 0 || porcentajeNum > 100) {
      return NextResponse.json(
        { error: "El porcentaje de comisión debe estar entre 0 y 100" },
        { status: 400 }
      )
    }

    // null/absent: the shop default applies. A blank is never coerced to 0.
    if (
      porcentajeComisionRecepcion != null &&
      (typeof porcentajeComisionRecepcion !== "number" ||
        !Number.isFinite(porcentajeComisionRecepcion) ||
        porcentajeComisionRecepcion < 0 ||
        porcentajeComisionRecepcion > 100)
    ) {
      return NextResponse.json(
        { error: "El porcentaje de recepción debe estar entre 0 y 100" },
        { status: 400 }
      )
    }

    const costoHoraNum = Number(costoHora ?? 0)
    if (!Number.isFinite(costoHoraNum) || costoHoraNum < 0) {
      return NextResponse.json(
        { error: "El costo por hora debe ser mayor o igual a 0" },
        { status: 400 }
      )
    }

    const especialidadesArr = Array.isArray(especialidades)
      ? especialidades.filter((e) => typeof e === "string" && e.length > 0)
      : []

    // Los emails de SUPERADMIN_EMAILS quedan reservados: el acceso al panel se
    // decide por email, así que un usuario de tenant con uno de ellos (y su
    // propia contraseña + 2FA) entraría a admin.*. Misma respuesta que un
    // duplicado, para no revelar cuáles son.
    if (isSuperadminEmail(email)) {
      return NextResponse.json(
        { error: "Ya existe un usuario con este email" },
        { status: 400 }
      )
    }

    // Verificar si el email ya existe
    const { data: existingUser } = await supabaseAdmin
      .from("users")
      .select("id")
      .eq("email", email)
      .single()

    if (existingUser) {
      return NextResponse.json(
        { error: "Ya existe un usuario con este email" },
        { status: 400 }
      )
    }

    const hashedPassword = await bcrypt.hash(password, 10)

    const { data: tecnico, error: dbError } = await supabaseAdmin
      .from("users")
      .insert({
        nombre,
        email,
        password: hashedPassword,
        rol: "TECNICO",
        organization_id: organizationId!,
        sucursal_id: sucursalId,
        email_verified: true,
        porcentaje_comision: porcentajeNum,
        porcentaje_comision_recepcion: porcentajeComisionRecepcion ?? null,
        costo_hora: costoHoraNum,
        telefono: telefono || null,
        especialidades: especialidadesArr,
        fecha_ingreso_tecnico: fechaIngresoTecnico || null,
        activo: true,
        // Usuario nuevo: el changelog anterior no le aplica (auditoría UX §5.1).
        last_seen_version: APP_VERSION,
      })
      .select("id, nombre, email, porcentaje_comision, porcentaje_comision_recepcion, costo_hora, telefono, especialidades, fecha_ingreso_tecnico, activo")
      .single()

    if (dbError) {
      // Trigger atomico de limite (race condition)
      if (isPlanLimitError(dbError)) {
        return planLimitErrorResponse(dbError)
      }
      throw dbError
    }

    return NextResponse.json(tecnico, { status: 201 })
  } catch (error) {
    console.error("Error creating tecnico:", error)
    return NextResponse.json(
      { error: "Error al crear técnico" },
      { status: 500 }
    )
  }
}

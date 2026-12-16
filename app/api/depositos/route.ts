import { NextResponse } from "next/server"
import { requireAuth, requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { sucursalParaEscritura, sucursalParaLectura } from "@/lib/sucursal"
import { despromoverPrincipalDeSucursal, depositoSugerido } from "@/lib/depositos"
import { z } from "zod"

const createSchema = z.object({
  nombre: z.string().trim().min(1, "Nombre requerido").max(100),
  codigo: z.string().trim().max(40).nullable().optional(),
  direccion: z.string().trim().max(300).nullable().optional(),
  notas: z.string().trim().max(500).nullable().optional(),
  principal: z.boolean().optional(),
})

function formatDeposito(row: any, sugeridoId: string | null = null) {
  return {
    id: row.id,
    nombre: row.nombre,
    codigo: row.codigo ?? null,
    direccion: row.direccion ?? null,
    notas: row.notas ?? null,
    principal: row.principal,
    activo: row.activo,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sucursalNombre: row.sucursales?.nombre ?? null,
    // Where stock lands when the user does not pick a deposito (see depositoSugerido).
    sugerido: sugeridoId !== null && row.id === sugeridoId,
  }
}

export async function GET(request: Request) {
  try {
    const { error, organizationId, role, session } = await requireAuth()
    if (error) return error

    const { searchParams } = new URL(request.url)
    const includeInactive = searchParams.get("includeInactive") === "true"

    const lectura = await sucursalParaLectura({
      role,
      userSucursalId: session!.user.sucursalId ?? null,
    })

    let query = supabaseAdmin
      .from("depositos")
      .select("*, sucursales(nombre)")
      .eq("organization_id", organizationId!)
      .is("deleted_at", null)
      .order("principal", { ascending: false })
      .order("nombre", { ascending: true })

    if (!includeInactive) {
      query = query.eq("activo", true)
    }

    if (!lectura.verTodas && lectura.sucursalId)
      query = query.eq("sucursal_id", lectura.sucursalId)

    const [{ data, error: dbErr }, sugeridoId] = await Promise.all([
      query,
      depositoSugerido({
        organizationId: organizationId!,
        role,
        userSucursalId: session!.user.sucursalId ?? null,
      }),
    ])
    if (dbErr) throw dbErr

    return NextResponse.json({ data: (data || []).map((row) => formatDeposito(row, sugeridoId)) })
  } catch (err) {
    console.error("Error fetching depositos:", err)
    return NextResponse.json({ error: "Error al obtener depósitos" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const { error, session, organizationId, role } = await requireAdmin()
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

    const body = await request.json()
    const data = createSchema.parse(body)

    // Un principal por SUCURSAL (migración 221): si se marca principal, se
    // despromueve solo el actual de ESA sucursal. Sin el filtro se caía el
    // principal de todas las demás. Secuencial; el unique index parcial protege
    // ante carrera. Si el alta de abajo falla se restaura el principal
    // anterior, para que la sucursal no quede sin ninguno.
    let restaurarPrincipal: (() => Promise<void>) | null = null
    if (data.principal) {
      const demote = await despromoverPrincipalDeSucursal({
        organizationId: organizationId!,
        sucursalId,
      })
      restaurarPrincipal = demote.restaurar
    }

    const { data: row, error: insertErr } = await supabaseAdmin
      .from("depositos")
      .insert({
        organization_id: organizationId!,
        nombre: data.nombre,
        codigo: data.codigo ?? null,
        direccion: data.direccion ?? null,
        notas: data.notas ?? null,
        principal: !!data.principal,
        activo: true,
        sucursal_id: sucursalId,
      })
      .select("*")
      .single()

    if (insertErr) {
      if (restaurarPrincipal) await restaurarPrincipal()
      if ((insertErr as any).code === "23505") {
        // El índice parcial de principal (uno por sucursal) y el de nombre
        // comparten código; el mensaje de Postgres nombra el índice violado.
        if (String((insertErr as any).message ?? "").includes("principal_unique")) {
          return NextResponse.json(
            { error: "Esa sucursal ya tiene un depósito principal. Intentá de nuevo." },
            { status: 400 }
          )
        }
        return NextResponse.json(
          { error: "Ya existe un depósito con ese nombre" },
          { status: 400 }
        )
      }
      throw insertErr
    }

    return NextResponse.json(formatDeposito(row), { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error creating deposito:", err)
    return NextResponse.json({ error: "Error al crear depósito" }, { status: 500 })
  }
}

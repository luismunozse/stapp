import { NextResponse } from "next/server"
import { requireInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { depositoPermitido, depositoPorDefecto, DEPOSITO_INVALIDO } from "@/lib/depositos"
import { z } from "zod"

const schema = z.object({
  cantidad: z.number().int().positive(),
  depositoId: z.string().min(1).nullable().optional(),
  motivo: z.string().trim().max(500).nullable().optional(),
})

// POST /api/inventario/[id]/kit/desensamblar
// Wrapper de desensamblar_kit_atomic.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { error, session, organizationId, userId, role } = await requireInventarioAccess()
    if (error) return error

    const { id } = await params
    const body = await request.json()
    const data = schema.parse(body)

    // La RPC solo verifica que el deposito exista (FK): sin esto un request
    // armado escribe stock en un deposito de otra org o de otra sucursal.
    if (
      data.depositoId &&
      !(await depositoPermitido({
        depositoId: data.depositoId,
        organizationId: organizationId!,
        role,
        userSucursalId: session?.user?.sucursalId ?? null,
        alcance: "sucursal",
      }))
    ) {
      return NextResponse.json({ error: DEPOSITO_INVALIDO }, { status: 400 })
    }

    // Sin deposito explicito, la entrada va al de la sucursal de quien opera
    // (resuelto en el servidor: no hace falta revalidarlo). null => ADMIN viendo
    // "todas" o sin deposito: se conserva el default de la RPC.
    const depositoDestino =
      data.depositoId ??
      (await depositoPorDefecto({
        organizationId: organizationId!,
        role,
        userSucursalId: session?.user?.sucursalId ?? null,
      }))

    const { data: result, error: rpcErr } = await supabaseAdmin.rpc(
      "desensamblar_kit_atomic",
      {
        p_kit_id: id,
        p_cantidad: data.cantidad,
        p_org_id: organizationId!,
        p_user_id: userId!,
        p_deposito_id: depositoDestino,
        p_motivo: data.motivo ?? null,
      }
    )

    if (rpcErr) {
      const code = (rpcErr as { code?: string }).code
      const msg = rpcErr.message || "Error al desensamblar kit"
      if (code === "P0002") {
        return NextResponse.json({ error: msg }, { status: 404 })
      }
      if (code === "P0003") {
        return NextResponse.json(
          { error: msg, code: "INSUFFICIENT_STOCK" },
          { status: 409 }
        )
      }
      if (code === "22023") {
        return NextResponse.json({ error: msg }, { status: 400 })
      }
      // Sin depósito elegido la RPC usa el principal (migración 427). Una
      // organización sin depósito principal no puede mover stock: es un
      // problema de configuración, no un 500.
      if (code === "P0011") {
        return NextResponse.json(
          { error: "La organización no tiene un depósito principal. Creá o marcá uno en Depósitos." },
          { status: 400 }
        )
      }
      throw rpcErr
    }

    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: err.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error desensamblando kit:", err)
    return NextResponse.json(
      { error: "Error al desensamblar kit" },
      { status: 500 }
    )
  }
}

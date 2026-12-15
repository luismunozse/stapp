import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAuth } from "@/lib/auth-utils"
import { resolverAlcanceOrdenesPorId } from "@/lib/ordenes/alcance-lectura"
import { leerReclamoEnAlcance } from "@/lib/garantias/reclamos"
import { esErrorReclamo } from "@/lib/garantias/errores"
import { ESTADOS_RECLAMO_ABIERTO } from "@/lib/garantias/reclamo-estado"
import { guardarFotoReclamo, listarFotosReclamo } from "@/lib/garantias/fotos-reclamo"
import { MIMES_FOTO_CELULAR } from "@/lib/fotos/carga-sesion"

const fotoSchema = z.object({
  data: z.string().min(1, "Falta la imagen"),
  mime: z.enum(MIMES_FOTO_CELULAR, { message: "La foto tiene que ser JPG, PNG o WebP." }),
})

async function alcanceDe() {
  const auth = await requireAuth()
  if (auth.error) return { error: auth.error }
  const alcance = await resolverAlcanceOrdenesPorId({
    role: auth.role,
    userId: auth.userId,
    userSucursalId: auth.session!.user.sucursalId ?? null,
  })
  return { auth, alcance }
}

/** GET /api/garantias/reclamos/[id]/fotos — fotos del reclamo, con URL firmada. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const r = await alcanceDe()
    if ("error" in r && r.error) return r.error
    const { auth, alcance } = r as Exclude<typeof r, { error: NextResponse }>
    const { id } = await params
    await leerReclamoEnAlcance(auth.organizationId!, id, alcance)
    const fotos = await listarFotosReclamo(auth.organizationId!, id)
    return NextResponse.json({ fotos })
  } catch (err) {
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error leyendo las fotos del reclamo:", err)
    return NextResponse.json({ error: "Error al leer las fotos del reclamo" }, { status: 500 })
  }
}

/**
 * POST /api/garantias/reclamos/[id]/fotos — sumar una foto (cualquier rol con
 * la garantía del reclamo en su alcance), mientras el reclamo está abierto.
 * Body: { data: base64, mime }.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const r = await alcanceDe()
    if ("error" in r && r.error) return r.error
    const { auth, alcance } = r as Exclude<typeof r, { error: NextResponse }>
    const { id } = await params
    const body = fotoSchema.parse(await request.json())
    const { reclamo } = await leerReclamoEnAlcance(auth.organizationId!, id, alcance)
    if (!ESTADOS_RECLAMO_ABIERTO.includes(reclamo.estado as (typeof ESTADOS_RECLAMO_ABIERTO)[number])) {
      return NextResponse.json(
        { error: "El reclamo ya está cerrado: no se le pueden sumar fotos.", code: "RECLAMO_CERRADO" },
        { status: 409 }
      )
    }
    const resultado = await guardarFotoReclamo({
      organizationId: auth.organizationId!,
      reclamoId: id,
      data: body.data,
      mime: body.mime,
      userId: auth.userId!,
    })
    if ("error" in resultado) return resultado.error
    return NextResponse.json(resultado.foto, { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    if (esErrorReclamo(err)) return err.toResponse()
    console.error("Error subiendo la foto del reclamo:", err)
    return NextResponse.json({ error: "Error al subir la foto" }, { status: 500 })
  }
}

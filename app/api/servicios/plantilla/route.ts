import { NextResponse } from "next/server"
import { z } from "zod"
import { requireAdmin } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { getRubro } from "@/lib/rubros"
import { serviciosSugeridos } from "@/lib/rubros/servicios-sugeridos"
import { normalizarTexto } from "@/lib/servicios/filtrar-servicios"
import { siguientesCodigos } from "@/lib/servicios/codigo-y-duracion"

const itemSchema = z.object({
  nombre: z.string().trim().min(1, "Falta el nombre de un servicio").max(120),
  categoria: z.string().trim().max(80).nullable().optional(),
  duracionEstimadaMin: z.number().int().positive().nullable().optional(),
  precio: z.number().min(0, "El precio no puede ser negativo"),
})

const crearSchema = z.object({
  items: z.array(itemSchema).min(1, "Elegí al menos un servicio").max(50),
})

/** Nombres (normalizados) y códigos de los servicios vigentes de la org. */
async function catalogoActual(organizationId: string) {
  const { data, error } = await supabaseAdmin
    .from("servicios")
    .select("codigo, nombre")
    .eq("organization_id", organizationId)
    .is("deleted_at", null)
  if (error) throw error
  return {
    codigos: (data ?? []).map((s: any) => s.codigo as string),
    nombres: new Set((data ?? []).map((s: any) => normalizarTexto(s.nombre))),
  }
}

// GET - Servicios sugeridos para el rubro de la org, marcando los que ya están cargados.
export async function GET() {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("rubro")
      .eq("id", organizationId!)
      .single()
    const rubro = getRubro(org?.rubro ?? null)
    const { nombres } = await catalogoActual(organizationId!)

    return NextResponse.json({
      rubro: { id: rubro.id, nombre: rubro.nombre },
      sugeridos: serviciosSugeridos(rubro.id).map((s) => ({
        ...s,
        yaCargado: nombres.has(normalizarTexto(s.nombre)),
      })),
    })
  } catch (err) {
    console.error("Error obteniendo la plantilla de servicios:", err)
    return NextResponse.json({ error: "Error al obtener la plantilla" }, { status: 500 })
  }
}

// POST - Crea en bloque los servicios elegidos de la plantilla, con código
// automático y en moneda local. Omite los que ya existen con el mismo nombre.
export async function POST(request: Request) {
  try {
    const { error, organizationId } = await requireAdmin()
    if (error) return error

    const { items } = crearSchema.parse(await request.json())
    const { codigos, nombres } = await catalogoActual(organizationId!)

    const vistos = new Set(nombres)
    const nuevos = items.filter((item) => {
      const clave = normalizarTexto(item.nombre)
      if (vistos.has(clave)) return false
      vistos.add(clave)
      return true
    })
    if (nuevos.length === 0) {
      return NextResponse.json({ creados: 0, omitidos: items.length })
    }

    const codigosNuevos = siguientesCodigos(codigos, nuevos.length)
    const { data, error: insertError } = await supabaseAdmin
      .from("servicios")
      .insert(
        nuevos.map((item, i) => ({
          organization_id: organizationId!,
          codigo: codigosNuevos[i],
          nombre: item.nombre,
          categoria: item.categoria || null,
          duracion_estimada_min: item.duracionEstimadaMin ?? null,
          precio: item.precio,
          activo: true,
          moneda: null,
        }))
      )
      .select("id")

    if (insertError) {
      if (insertError.code === "23505") {
        // Otro usuario cargó un servicio con uno de estos códigos en el medio.
        return NextResponse.json(
          { error: "Se cargó otro servicio al mismo tiempo. Volvé a intentarlo." },
          { status: 409 }
        )
      }
      console.error("Error creando servicios desde la plantilla:", insertError)
      return NextResponse.json({ error: "Error al crear los servicios" }, { status: 500 })
    }

    return NextResponse.json(
      { creados: (data ?? []).length, omitidos: items.length - nuevos.length },
      { status: 201 }
    )
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error creando servicios desde la plantilla:", err)
    return NextResponse.json({ error: "Error al crear los servicios" }, { status: 500 })
  }
}

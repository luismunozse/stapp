import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"

/**
 * Barrera de idempotencia para las altas que la cola offline puede reenviar
 * (órdenes, clientes, recepciones).
 *
 * Usa la misma tabla que los cobros, `pago_idempotency` (mig. 393), y la misma
 * `idempotencyKey` en el cuerpo del pedido que ya mandan ventas y cobros: una
 * fila por clave, con la respuesta guardada. Las claves de alta llevan prefijo
 * para no cruzarse con las de un cobro, cuyas filas escriben las funciones SQL.
 *
 * - Primer pedido con la clave: reclama la fila, corre el alta y guarda la
 *   respuesta.
 * - Reintento con la misma clave: devuelve la respuesta guardada, sin crear nada.
 * - Reintento mientras el primero sigue en curso: 409, para que el cliente
 *   vuelva a probar en vez de crear un duplicado.
 * - Si el alta falla, la fila se libera y el reintento vuelve a intentarlo.
 *
 * Sin clave no hay barrera y el alta corre como siempre.
 */

export type AmbitoAlta = "orden" | "cliente" | "recepcion"

/** Pasado este tiempo, un reclamo sin respuesta ya no es "en curso": quedó a medias. */
const RECLAMO_EN_CURSO_MS = 5 * 60_000

interface RespuestaGuardada {
  status: number
  body: unknown
}

function claveValida(key: unknown): key is string {
  return typeof key === "string" && key.length > 0 && key.length <= 100
}

export async function conIdempotenciaDeAlta(
  opts: { organizationId: string; ambito: AmbitoAlta; idempotencyKey: unknown },
  crear: () => Promise<NextResponse>
): Promise<NextResponse> {
  if (!claveValida(opts.idempotencyKey)) return crear()

  const organizationId = opts.organizationId
  const clave = `alta:${opts.ambito}:${opts.idempotencyKey}`

  const { error: errorReclamo } = await supabaseAdmin
    .from("pago_idempotency")
    .insert({ organization_id: organizationId, idempotency_key: clave })

  if (errorReclamo) {
    if ((errorReclamo as { code?: string }).code !== "23505") {
      // La barrera no está disponible: mejor crear sin ella que no poder crear.
      console.warn(`[idempotencia-alta] sin barrera para ${opts.ambito}:`, errorReclamo)
      return crear()
    }

    const { data: existente } = await supabaseAdmin
      .from("pago_idempotency")
      .select("response, created_at")
      .eq("organization_id", organizationId)
      .eq("idempotency_key", clave)
      .maybeSingle()

    const guardada = existente?.response as RespuestaGuardada | null | undefined
    if (guardada && typeof guardada === "object" && "body" in guardada) {
      return NextResponse.json(guardada.body, { status: guardada.status || 201 })
    }

    const creadoEn = existente?.created_at ? new Date(existente.created_at).getTime() : Date.now()
    const quedoAMedias = Date.now() - creadoEn > RECLAMO_EN_CURSO_MS
    return NextResponse.json(
      {
        error: quedoAMedias
          ? "Esta operación quedó a medio registrar. Revisá si ya figura antes de volver a cargarla."
          : "La operación ya se está registrando. Volvé a intentar en unos segundos.",
      },
      { status: 409 }
    )
  }

  const liberar = async () => {
    const { error } = await supabaseAdmin
      .from("pago_idempotency")
      .delete()
      .eq("organization_id", organizationId)
      .eq("idempotency_key", clave)
    if (error) console.error("[idempotencia-alta] no se pudo liberar la clave:", error)
  }

  let respuesta: NextResponse
  try {
    respuesta = await crear()
  } catch (err) {
    await liberar()
    throw err
  }

  if (!respuesta.ok) {
    // No se creó nada: el reintento tiene que poder volver a intentarlo.
    await liberar()
    return respuesta
  }

  let body: unknown
  try {
    body = await respuesta.clone().json()
  } catch {
    body = null
  }
  const { error: errorGuardar } = await supabaseAdmin
    .from("pago_idempotency")
    .update({ response: { status: respuesta.status, body } })
    .eq("organization_id", organizationId)
    .eq("idempotency_key", clave)
  if (errorGuardar) {
    // La fila queda reclamada sin respuesta: un reintento recibe 409 en vez de
    // duplicar. Es el lado seguro del fallo.
    console.error("[idempotencia-alta] no se pudo guardar la respuesta:", errorGuardar)
  }

  return respuesta
}

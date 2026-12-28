import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { patronCandidatosTelefono, ultimos10Digitos } from "@/lib/whatsapp/respuesta-presupuesto"
import { TELEFONO_REPETIDO, mensajeTelefonoRepetido, nombrarClientes } from "./telefono-repetido"

/** Con menos dígitos el patrón trae medio padrón: se compara el texto tal cual. */
const MIN_DIGITOS = 7

/** El mismo número escrito distinto: "11 2345-6789" y "+54 9 11 2345 6789". */
export function mismoTelefono(a: string | null | undefined, b: string | null | undefined): boolean {
  const digitos = ultimos10Digitos(a)
  return digitos.length >= MIN_DIGITOS ? digitos === ultimos10Digitos(b) : a === b
}

/**
 * Nombres de los clientes de la organización que ya tienen ese teléfono, del
 * más antiguo al más nuevo. Lanza si la lectura falla: "no pude mirar" no es
 * "no hay ninguno".
 */
async function clientesConTelefono(
  organizationId: string,
  telefono: string,
  excluirId?: string
): Promise<string[]> {
  const digitos = ultimos10Digitos(telefono)
  let consulta = supabaseAdmin
    .from("clientes")
    .select("nombre, telefono")
    .eq("organization_id", organizationId)
  // El patrón es un prefiltro que tolera espacios y guiones; decide mismoTelefono.
  consulta = digitos.length >= MIN_DIGITOS
    ? consulta.ilike("telefono", patronCandidatosTelefono(digitos))
    : consulta.eq("telefono", telefono)
  if (excluirId) consulta = consulta.neq("id", excluirId)

  const { data, error } = await consulta.order("created_at", { ascending: true }).limit(200)
  if (error) throw error
  return ((data ?? []) as { nombre: string; telefono: string | null }[])
    .filter((c) => mismoTelefono(telefono, c.telefono))
    .map((c) => c.nombre)
}

/**
 * El 409 con el aviso, o `null` si el teléfono está libre. Quien no ve los
 * teléfonos tampoco puede buscar por ellos, así que no se le dice de quién es.
 */
export async function avisoTelefonoRepetido(opts: {
  organizationId: string
  telefono: string
  verTelefono: boolean
  excluirId?: string
}): Promise<NextResponse | null> {
  const nombres = await clientesConTelefono(opts.organizationId, opts.telefono, opts.excluirId)
  if (nombres.length === 0) return null
  const quienes = opts.verTelefono ? nombrarClientes(nombres) : null
  return NextResponse.json(
    { error: mensajeTelefonoRepetido(quienes), code: TELEFONO_REPETIDO, quienes },
    { status: 409 }
  )
}

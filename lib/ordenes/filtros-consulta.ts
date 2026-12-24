/**
 * Los filtros de la lista de órdenes, aplicados a una consulta. Los usan la lista
 * (GET /api/ordenes) y el archivo exportado: si cada uno tuviera su copia, el Excel
 * traería otra cosa que la que se ve.
 */
import { MAX_CLIENTES_EN_BUSQUEDA } from "@/lib/busqueda-clientes"
import {
  COBRO_PENDIENTE_ESTADOS_COBRO,
  COBRO_PENDIENTE_ESTADOS_ORDEN,
  ESTADOS_ACTIVOS,
} from "@/lib/ordenes/filtros-url"
import { ESTADOS_SIN_VENCIMIENTO_IN, limitesHoyUtc } from "@/lib/ordenes/vencimiento"
import { terminoDeBusquedaSeguro } from "@/lib/sucursal-ordenes"
import { supabaseAdmin } from "@/lib/supabase"
import { dayRangeUtc } from "@/lib/timezone"

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/

type LeerParam = (nombre: string) => string | null | undefined

/** Los filtros de fecha y vencimiento son días de la organización: necesitan su zona. */
export function filtrosUsanDiaDeLaOrg(leer: LeerParam): boolean {
  const vencimiento = leer("vencimiento")
  return (
    ["fechaDesde", "fechaHasta", "fechaPrometidaDesde", "fechaPrometidaHasta", "fechaEntregaDesde", "fechaEntregaHasta"].some(
      (k) => !!leer(k)
    ) ||
    vencimiento === "vencidas" ||
    vencimiento === "venceHoy"
  )
}

/**
 * Aplica todos los filtros menos la búsqueda y el alcance. Las condiciones OR se
 * devuelven aparte para que quien consulta las combine en una sola expresión.
 */
export function aplicarFiltrosOrdenes(consulta: any, leer: LeerParam, tz: string): { query: any; or: string[] } {
  let query = consulta
  const or: string[] = []

  const estado = leer("estado")
  if (estado) query = query.eq("estado", estado)
  const tecnicoId = leer("tecnicoId")
  if (tecnicoId) query = query.eq("tecnico_id", tecnicoId)
  const vehiculoId = leer("vehiculoId")
  if (vehiculoId) query = query.eq("vehiculo_id", vehiculoId)
  const clienteId = leer("clienteId")
  if (clienteId) query = query.eq("cliente_id", clienteId)

  // Días calendario de la ORGANIZACIÓN: `${fecha}T00:00:00` sin offset es medianoche UTC, y en
  // UTC-3 dejaba afuera (o metía en el día siguiente) lo ingresado/entregado entre las 21 y las
  // 24 h. Una fecha que no es YYYY-MM-DD se ignora (antes PostgREST la rechazaba con un 500).
  for (const [param, columna] of [
    ["fecha", "fecha_ingreso"],
    ["fechaPrometida", "fecha_prometida"],
    ["fechaEntrega", "fecha_entrega"],
  ]) {
    const desde = leer(`${param}Desde`) ?? ""
    if (FECHA_RE.test(desde)) query = query.gte(columna, dayRangeUtc(desde, tz).desde)
    const hasta = leer(`${param}Hasta`) ?? ""
    if (FECHA_RE.test(hasta)) query = query.lte(columna, dayRangeUtc(hasta, tz).hasta)
  }

  const tipoDispositivo = leer("tipoDispositivo")
  if (tipoDispositivo) query = query.eq("tipo_dispositivo", tipoDispositivo)
  const marca = leer("marca")
  if (marca) query = query.ilike("marca", `%${marca}%`)
  const estadoCobro = leer("estadoCobro")
  if (estadoCobro) query = query.eq("estado_cobro", estadoCobro)

  const conPresupuesto = leer("conPresupuesto")
  if (conPresupuesto === "si") query = query.not("presupuesto", "is", null).gt("presupuesto", 0)
  else if (conPresupuesto === "no") or.push("presupuesto.is.null,presupuesto.eq.0")

  const conSena = leer("conSena")
  if (conSena === "si") query = query.gt("sena", 0)
  else if (conSena === "no") or.push("sena.is.null,sena.eq.0")

  if (leer("activas") === "true") query = query.in("estado", [...ESTADOS_ACTIVOS])

  // Misma definición que la tarjeta del dashboard (lib/dashboard/datos.ts).
  // Una orden con el saldo ya cargado a cuenta corriente sigue entrando acá
  // (la tarjeta también la cuenta) y en la fila se ve "En cuenta corriente",
  // no "Debe". Sacarla del filtro paginado pediría un anti-join contra
  // cuenta_corriente que PostgREST no expresa sin una vista o RPC.
  if (leer("cobroPendiente") === "true") {
    query = query
      .in("estado_cobro", [...COBRO_PENDIENTE_ESTADOS_COBRO])
      .in("estado", [...COBRO_PENDIENTE_ESTADOS_ORDEN])
      .gt("costo_final", 0)
  }

  if (leer("sinTecnico") === "true") query = query.is("tecnico_id", null)

  // Misma regla que las etiquetas de la lista (lib/ordenes/vencimiento.ts): una
  // orden vence cuando termina el día prometido en la zona de la organización,
  // no a la hora en que quedó guardada la fecha (9:00 de Argentina).
  const vencimiento = leer("vencimiento")
  if (vencimiento === "vencidas") {
    query = query.lt("fecha_prometida", limitesHoyUtc(tz).desde).not("estado", "in", ESTADOS_SIN_VENCIMIENTO_IN)
  } else if (vencimiento === "venceHoy") {
    const { desde, hasta } = limitesHoyUtc(tz)
    query = query
      .gte("fecha_prometida", desde)
      .lte("fecha_prometida", hasta)
      .not("estado", "in", ESTADOS_SIN_VENCIMIENTO_IN)
  }

  return { query, or }
}

/** Condición OR de la búsqueda libre: equipo, código, marca, serie, número y cliente. */
export async function condicionBusquedaOrdenes(
  search: string,
  opciones: { organizationId: string; verTelefono: boolean }
): Promise<string> {
  // The term goes into two filter strings (clients here, orders below). It is sanitized once:
  // a comma or a parenthesis would make the client lookup a syntax error (400) and silently
  // drop the client-name matches, and in the orders filter it could close the group around the
  // branch scope and add a clause next to it.
  const termino = terminoDeBusquedaSeguro(search)

  // Primero buscar IDs de clientes que coincidan con la búsqueda
  const { data: clientesMatch } = await supabaseAdmin
    .from("clientes")
    .select("id")
    .eq("organization_id", opciones.organizationId)
    // Quien no ve teléfonos no busca por teléfono: probar dígitos lo iría revelando.
    .or(opciones.verTelefono ? `nombre.ilike.%${termino}%,telefono.ilike.%${termino}%` : `nombre.ilike.%${termino}%`)
    .order("id", { ascending: false })
    .limit(MAX_CLIENTES_EN_BUSQUEDA)

  const clienteIds = clientesMatch?.map((c) => c.id) || []

  // Construir filtros de búsqueda (sin ::text que no es válido en PostgREST).
  const filters = [
    `dispositivo.ilike.%${termino}%`,
    `codigo_orden.ilike.%${termino}%`,
    `marca.ilike.%${termino}%`,
    `imei.ilike.%${termino}%`,
  ]

  // Si el search es numérico y entra en rango INT32, buscar por numero_orden exacto.
  // Evita errores de PostgREST cuando se buscan IMEIs/seriales largos.
  const searchNum = parseInt(search, 10)
  if (!isNaN(searchNum) && searchNum >= 0 && searchNum <= 2147483647 && /^\d+$/.test(search)) {
    filters.push(`numero_orden.eq.${searchNum}`)
  }

  if (clienteIds.length > 0) filters.push(`cliente_id.in.(${clienteIds.join(",")})`)

  return filters.join(",")
}

import { randomBytes } from "crypto"
import { supabaseAdmin } from "@/lib/supabase"
import { getNextOrderNumberByType } from "@/lib/counters"
import { ESTADOS_ACTIVOS } from "@/lib/order-states"
import { deletePracticeData } from "@/lib/onboarding/practica"
import { isPlanLimitError } from "@/lib/plan-limits"
import { agregarLineaServicio } from "@/lib/servicios/agregar-linea-orden.server"
import { nombreConVariante } from "@/lib/servicios/variantes"
import { getPrincipalId } from "@/lib/sucursal"
import { tecnicoAsignable } from "@/lib/sucursal-ordenes"
import { checkPlanLimit, hasValidAccess } from "@/lib/subscriptions"
import { avisarAlTaller } from "./avisar.server"
import { proximaDesde } from "./fechas"
import { precioDeMantenimiento, type PrecioMantenimiento } from "./mantenimiento"

/** Lo que necesita `generarOrdenDeMantenimiento` de cada fila. */
export const MANTENIMIENTO_GENERAR_SELECT =
  "*, servicios(id, nombre, precio, moneda, variantes, deleted_at), clientes(nombre, tipo_precio, descuento_pct), " +
  "sucursales(activo, deleted_at), organizations!inner(zona_horaria, activo, deleted_at), " +
  "tecnico:users!mantenimientos_tecnico_id_fkey(id, nombre, rol, sucursal_id, deleted_at, acceso_bloqueado_at, porcentaje_comision, costo_hora)"

export type ResultadoMantenimiento = "creada" | "sin_cupo" | "suspendido" | "en_curso"

/**
 * Una orden sin terminar de armar más vieja que esto quedó de una corrida
 * cortada: ninguna dura tanto. Más nueva, la puede estar armando otra.
 */
const CORTADA_DESDE_MS = 5 * 60_000

interface OrdenGenerada {
  id: string
  codigo_orden: string | null
  numero_orden: number
  tecnico_id: string | null
  fecha_ingreso: string
}

const ORDEN_SELECT = "id, codigo_orden, numero_orden, tecnico_id, fecha_ingreso"

const codigoDe = (o: { codigo_orden: string | null; numero_orden: number }) => o.codigo_orden ?? `#${o.numero_orden}`

/**
 * Crea la orden de un mantenimiento vencido y lo pasa a la próxima fecha.
 *
 * Se inserta la orden primero y la fecha se corre al final: si la corrida se
 * corta en el medio, la siguiente encuentra la orden por mantenimiento + fecha
 * (índice único de la 470) y completa lo que falte sin crear otra.
 */
export async function generarOrdenDeMantenimiento(m: any, hoy: string): Promise<ResultadoMantenimiento> {
  const notas: string[] = []
  const precio = precioDeMantenimiento(m)

  const previa = await buscarOrdenDeEstaFecha(m)
  if (previa && Date.now() - new Date(previa.fecha_ingreso).getTime() < CORTADA_DESDE_MS) return "en_curso"

  let orden = previa
  if (!orden) {
    // Suspendido, el taller no puede escribir nada: la orden espera a que regularice.
    if (!(await hasValidAccess(m.organization_id)).hasAccess) return "suspendido"
    if (!(await hayCupo(m.organization_id))) return await sinCupo(m)

    const creada = await crearOrden(m, precio)
    if (creada === "sin_cupo") return await sinCupo(m)
    if (creada === "en_curso") return "en_curso"
    orden = creada
  }

  notas.push(...(await cargarServicio(m, orden.id, precio)))
  if (m.tecnico && !orden.tecnico_id) notas.push(`Quedó sin técnico: ${m.tecnico.nombre} ya no está disponible.`)

  const anterior = await ordenAnteriorSinTerminar(m, orden.id)
  if (anterior) notas.push(`La orden anterior, ${codigoDe(anterior)}, sigue sin terminar.`)

  if (!(await correrFecha(m, hoy))) return "en_curso"

  await avisarAlTaller({
    organizationId: m.organization_id,
    clienteId: m.cliente_id,
    ordenId: orden.id,
    tecnicoId: orden.tecnico_id,
    title: `Orden ${codigoDe(orden)} creada por mantenimiento`,
    body: [`${m.clientes.nombre}: ${m.descripcion}.`, `${nombreDelServicio(m, precio)}.`, ...notas].join(" "),
    actionUrl: `/ordenes/${orden.id}`,
  })
  return "creada"
}

function nombreDelServicio(m: any, precio: PrecioMantenimiento | null): string {
  return m.servicios ? nombreConVariante(m.servicios.nombre, precio?.variante) : "Mantenimiento"
}

/**
 * Mira el límite que aplica el trigger al insertar, que además del plan cuenta
 * el propio del taller. Si no coincidieran, el insert rebotaría después de gastar
 * un número de orden, y volvería a gastar otro cada hora.
 */
async function hayCupo(organizationId: string): Promise<boolean> {
  // De acá sale lo usado en el mes: reinicia el contador si el mes cambió.
  const { current } = await checkPlanLimit(organizationId, "ordenes")
  const { data: limite, error } = await supabaseAdmin.rpc("get_plan_limit", { org_id: organizationId, limit_type: "ordenes" })
  if (error) throw error
  return limite === null || current < limite
}

async function buscarOrdenDeEstaFecha(m: any): Promise<OrdenGenerada | null> {
  const { data, error } = await supabaseAdmin
    .from("ordenes_servicio")
    .select(ORDEN_SELECT)
    .eq("mantenimiento_id", m.id)
    .eq("mantenimiento_fecha", m.proxima_fecha)
    .maybeSingle()
  if (error) throw error
  return data
}

async function ordenAnteriorSinTerminar(m: any, ordenId: string) {
  const { data, error } = await supabaseAdmin
    .from("ordenes_servicio")
    .select("codigo_orden, numero_orden")
    .eq("mantenimiento_id", m.id)
    .neq("id", ordenId)
    .in("estado", ESTADOS_ACTIVOS)
    .order("mantenimiento_fecha", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data as { codigo_orden: string | null; numero_orden: number } | null
}

async function crearOrden(m: any, precio: PrecioMantenimiento | null): Promise<OrdenGenerada | "sin_cupo" | "en_curso"> {
  const sucursalSirve = m.sucursales?.activo && !m.sucursales.deleted_at
  const sucursalId: string | null = sucursalSirve ? m.sucursal_id : await getPrincipalId(m.organization_id)

  const t = m.tecnico
  const tecnico =
    t && !t.deleted_at && !t.acceso_bloqueado_at && t.rol === "TECNICO" && tecnicoAsignable(t, sucursalId, null) ? t : null

  const { codigo, numero } = await getNextOrderNumberByType(m.organization_id, m.tipo_dispositivo)
  const { data, error } = await supabaseAdmin
    .from("ordenes_servicio")
    .insert({
      numero_orden: numero,
      codigo_orden: codigo,
      organization_id: m.organization_id,
      sucursal_id: sucursalId,
      cliente_id: m.cliente_id,
      dispositivo: m.descripcion,
      tipo_dispositivo: m.tipo_dispositivo,
      problema_reportado: nombreDelServicio(m, precio),
      public_token: randomBytes(16).toString("hex"),
      estado: "RECIBIDO",
      tecnico_id: tecnico?.id ?? null,
      ...(tecnico
        ? {
            porcentaje_comision: Number(tecnico.porcentaje_comision ?? 0),
            costo_hora_snapshot: Number(tecnico.costo_hora ?? 0),
          }
        : {}),
      mantenimiento_id: m.id,
      mantenimiento_fecha: m.proxima_fecha,
    })
    .select(ORDEN_SELECT)
    .single()

  if (error) {
    if (isPlanLimitError(error)) return "sin_cupo"
    // Otra corrida la insertó recién. Cualquier otro choque es un error de verdad.
    if (error.code === "23505" && error.message.includes("ordenes_servicio_mantenimiento_uidx")) return "en_curso"
    throw error
  }

  const { error: eventoError } = await supabaseAdmin.from("orden_eventos").insert({
    orden_id: data.id,
    organization_id: m.organization_id,
    tipo: "CAMBIO_ESTADO",
    estado_nuevo: "RECIBIDO",
    descripcion: "Orden creada por un mantenimiento programado",
  })
  if (eventoError) console.error("[mantenimientos] no se pudo guardar el evento de creación:", eventoError.message)

  // La primera orden real reemplaza a la de práctica, igual que en el alta.
  try {
    await deletePracticeData(m.organization_id)
  } catch (err) {
    console.error("[mantenimientos] no se pudieron borrar los datos de práctica:", err)
  }

  return data
}

/** Carga el servicio si la orden no lo tiene. Devuelve lo que el taller tiene que saber. */
async function cargarServicio(m: any, ordenId: string, precio: PrecioMantenimiento | null): Promise<string[]> {
  if (!precio) return ["El servicio ya no está en tu lista: cargalo a mano en la orden."]

  const { data: lineas, error } = await supabaseAdmin.from("servicios_orden").select("id").eq("orden_id", ordenId).limit(1)
  if (error) throw error
  if (lineas && lineas.length > 0) return []

  try {
    const r = await agregarLineaServicio({
      ordenId,
      organizationId: m.organization_id,
      linea: {
        tipo: "catalogo",
        servicioId: m.servicio_id,
        cantidad: 1,
        ...(precio.variante ? { variante: precio.variante } : {}),
        ...(precio.moneda ? { precioOrigen: precio.precio } : { precioUnitario: precio.precio }),
        incluidoEnPresupuesto: false,
      },
    })
    if (!r.ok) throw new Error(`rechazado: ${r.respuesta.status}`)
  } catch (error) {
    console.error("[mantenimientos] no se pudo cargar el servicio en la orden", ordenId, error)
    return ["No se pudo cargar el servicio: agregalo desde la solapa Servicios."]
  }

  const notas: string[] = []
  if (precio.fijoDescartado) notas.push("El servicio cambió de moneda: se usó el precio de la lista en vez del fijo.")
  if (precio.varianteFaltante) {
    const conFijo = m.precio_fijo != null && !precio.fijoDescartado
    notas.push(`El servicio ya no tiene el modelo "${m.variante}"${conFijo ? "." : ": se usó el precio general."}`)
  }
  return notas
}

/** Una sola orden aunque haya meses atrasados: sigue en la primera fecha después de hoy. */
async function correrFecha(m: any, hoy: string): Promise<boolean> {
  const manana = new Date(Date.parse(`${hoy}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  const { data, error } = await supabaseAdmin
    .from("mantenimientos")
    .update({
      proxima_fecha: proximaDesde(manana, m.proxima_fecha, m.dia_del_mes, m.cada_meses),
      updated_at: new Date().toISOString(),
    })
    .eq("id", m.id)
    .eq("proxima_fecha", m.proxima_fecha)
    .select("id")
  if (error) throw error
  return (data ?? []).length > 0
}

/** La fecha no se corre: se reintenta cada hora y se avisa una sola vez por vencimiento. */
async function sinCupo(m: any): Promise<"sin_cupo"> {
  if (m.aviso_sin_cupo_fecha === m.proxima_fecha) return "sin_cupo"

  const { error } = await supabaseAdmin
    .from("mantenimientos")
    .update({ aviso_sin_cupo_fecha: m.proxima_fecha })
    .eq("id", m.id)
  if (error) throw error

  await avisarAlTaller({
    organizationId: m.organization_id,
    clienteId: m.cliente_id,
    title: "No se creó una orden de mantenimiento",
    body: `${m.clientes.nombre}: ${m.descripcion}. Llegaste al límite de órdenes de tu plan. Se crea sola cuando vuelva a haber lugar.`,
    actionUrl: `/clientes/${m.cliente_id}`,
  })
  return "sin_cupo"
}

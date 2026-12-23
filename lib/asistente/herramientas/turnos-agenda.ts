import { z } from "zod"
import { supabaseAdmin } from "@/lib/supabase"
import { fetchAllRows } from "@/lib/fetch-all-rows"
import { puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { dayRangeUtc, todayInTimeZone } from "@/lib/timezone"
import { ESTADO_LABELS } from "@/lib/turno-colors"
import { rubroAgendaPorVehiculo } from "@/lib/turnos/etiqueta"
import { TIPO_TURNO_LABELS } from "@/lib/turnos/tipos"
import { sumarDias } from "@/lib/ventas/periodo-resumen"
import type { EstadoTurno, TipoTurno } from "@/types"
import { sucursalDeLectura } from "./alcance-lista"
import { MAX_FILAS, horaLocal, unoDe } from "./comun"
import type { ContextoHerramienta, Herramienta } from "./tipos"

const MAX_DIAS = 7
const MAX_TEXTO = 160

const inputSchema = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dias: z.number().int().min(1).max(MAX_DIAS).optional(),
})

const SELECT_TURNO =
  "id, inicio, fin, estado, tipo, direccion, tipo_dispositivo, marca, modelo, numero_serie, problema_reportado, cliente_id, cliente_snapshot, orden_id, clientes(nombre,telefono), users:tecnico_id(nombre), ordenes_servicio:orden_id(numero_orden), sucursales(nombre)"

/** Cancelados y ausentes: no ocupan lugar en la agenda. */
const NO_OCURREN: readonly string[] = ["cancelado", "no_show"]

const recortar = (texto: string | null | undefined) =>
  texto && texto.length > MAX_TEXTO ? `${texto.slice(0, MAX_TEXTO)}…` : (texto ?? null)

/** El módulo Agenda y el rubro de la organización. Sin respuesta, la agenda se toma como apagada. */
async function agendaDe({ actor }: ContextoHerramienta): Promise<{ activa: boolean; porVehiculo: boolean }> {
  const { data, error } = await supabaseAdmin
    .from("organizations")
    .select("modulo_agenda, rubro")
    .eq("id", actor.organizationId)
    .single()
  if (error || !data) return { activa: false, porVehiculo: false }
  return { activa: data.modulo_agenda === true, porVehiculo: rubroAgendaPorVehiculo(data.rubro) }
}

export const turnosAgenda: Herramienta = {
  etiqueta: "Mirando la agenda…",
  definicion: {
    name: "turnos_agenda",
    description:
      "Turnos de la agenda de un día, o de hasta 7 días seguidos: hora, cliente, equipo o vehículo (con patente o número de serie), técnico, tipo, estado y orden asociada. Un técnico recibe solo los turnos asignados a él. Si no se indica fecha, toma hoy. Usala para \"¿qué turnos hay hoy?\", \"¿qué tengo agendado mañana?\" o \"¿a qué hora viene Juan?\".",
    input_schema: {
      type: "object",
      properties: {
        fecha: { type: "string", description: "Primer día a consultar (YYYY-MM-DD). Por defecto, hoy." },
        dias: { type: "integer", description: "Cuántos días seguidos desde esa fecha (1 a 7, por defecto 1)." },
      },
      additionalProperties: false,
    },
    strict: true,
  },

  async disponible(ctx) {
    if (!["ADMIN", "VENDEDOR", "TECNICO"].includes(ctx.actor.role)) return false
    return (await agendaDe(ctx)).activa
  },

  async ejecutar(input, ctx) {
    const f = inputSchema.parse(input)
    const { actor } = ctx
    const agenda = await agendaDe(ctx)
    if (!agenda.activa) throw new Error("turnos_agenda: módulo apagado")

    const desde = f.fecha ?? todayInTimeZone(ctx.zonaHoraria)
    const hasta = sumarDias(desde, (f.dias ?? 1) - 1)
    const sucursalId = sucursalDeLectura(ctx)

    // Mismo alcance que GET /api/turnos: el técnico, los suyos, y además el filtro de sucursal.
    const [turnos, verTelefono] = await Promise.all([
      fetchAllRows<any>(
        "turnos",
        SELECT_TURNO,
        (q) => {
          let query = q
            .eq("organization_id", actor.organizationId)
            .gte("inicio", dayRangeUtc(desde, ctx.zonaHoraria).desde)
            .lte("inicio", dayRangeUtc(hasta, ctx.zonaHoraria).hasta)
          if (actor.role === "TECNICO") query = query.eq("tecnico_id", actor.userId)
          if (sucursalId) query = query.eq("sucursal_id", sucursalId)
          return query
        },
        [{ column: "inicio" }]
      ),
      puedeVerTelefonoClientes(actor.role, actor.organizationId),
    ])

    const porEstado: Record<string, number> = {}
    for (const t of turnos) {
      const etiqueta = ESTADO_LABELS[t.estado as EstadoTurno] ?? t.estado
      porEstado[etiqueta] = (porEstado[etiqueta] ?? 0) + 1
    }
    // Si no entran todos, quedan afuera primero los que no van a ocurrir.
    const mostrados = [
      ...turnos.filter((t) => !NO_OCURREN.includes(t.estado)),
      ...turnos.filter((t) => NO_OCURREN.includes(t.estado)),
    ]
      .slice(0, MAX_FILAS)
      .sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime())

    return {
      datos: {
        periodo: { desde, hasta },
        link: "/agenda",
        alcance:
          actor.role === "TECNICO"
            ? "Solo los turnos asignados al técnico que pregunta."
            : sucursalId
              ? "Una sola sucursal."
              : "Todas las sucursales.",
        total: turnos.length,
        porEstado,
        ...(turnos.length > mostrados.length && {
          aviso: `Se muestran ${mostrados.length} de ${turnos.length} turnos: el resto está en la pantalla Agenda.`,
        }),
        turnos: mostrados.map((t) => {
          const cliente = unoDe<any>(t.clientes)
          const orden = unoDe<any>(t.ordenes_servicio)
          return {
            fecha: todayInTimeZone(ctx.zonaHoraria, new Date(t.inicio)),
            hora: horaLocal(t.inicio, ctx.zonaHoraria),
            horaFin: t.fin ? horaLocal(t.fin, ctx.zonaHoraria) : null,
            estado: ESTADO_LABELS[t.estado as EstadoTurno] ?? t.estado,
            tipo: TIPO_TURNO_LABELS[t.tipo as TipoTurno] ?? t.tipo,
            cliente: cliente?.nombre ?? t.cliente_snapshot?.nombre ?? "Sin cliente",
            ...(t.cliente_id && { linkCliente: `/clientes/${t.cliente_id}` }),
            telefono: verTelefono
              ? (cliente?.telefono ?? t.cliente_snapshot?.telefono ?? null)
              : "sin permiso para ver el teléfono",
            [agenda.porVehiculo ? "vehiculo" : "equipo"]:
              [t.tipo_dispositivo, t.marca, t.modelo].filter(Boolean).join(" · ") || null,
            [agenda.porVehiculo ? "patente" : "numeroDeSerie"]: t.numero_serie ?? null,
            problema: recortar(t.problema_reportado),
            direccion: recortar(t.direccion),
            tecnico: unoDe<any>(t.users)?.nombre ?? "Sin asignar",
            ...(!sucursalId && { sucursal: unoDe<any>(t.sucursales)?.nombre ?? null }),
            ...(t.orden_id && { orden: orden?.numero_orden ?? null, linkOrden: `/ordenes/${t.orden_id}` }),
          }
        }),
      },
      filas: mostrados.length,
    }
  },
}

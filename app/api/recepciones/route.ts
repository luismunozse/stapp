import { NextResponse } from "next/server"
import { randomBytes } from "crypto"
import { z } from "zod"
import { requireAuth } from "@/lib/auth-utils"
import { puedeVerTelefonoClientes, conTelefonoSegunPermiso } from "@/lib/telefono-cliente"
import { supabaseAdmin } from "@/lib/supabase"
import { hasPlanFeature } from "@/lib/subscriptions"
import { enforcePlanLimit, isPlanLimitError, planLimitErrorResponse } from "@/lib/plan-limits"
import { createAuditLogger } from "@/lib/audit"
import { uploadOrderPhoto, base64ToBuffer } from "@/lib/storage"
import { sucursalParaEscritura } from "@/lib/sucursal"
import { resolveOperador } from "@/lib/operadores"
import { tipoValidaImei } from "@/lib/tipos-dispositivo-config"
import { isValidImei } from "@/lib/imei"
import { deletePracticeData } from "@/lib/onboarding/practica"
import { conIdempotenciaDeAlta } from "@/lib/idempotencia-alta"
import { danoInputSchema, validarDanosParaTipo, MAX_DANOS_POR_ORDEN, mensajeErrorDanos } from "@/lib/ordenes/danos"

const FEATURE_KEY = "recepcion_multiple"

const fotoSchema = z.object({
  data: z.string(),
  mime: z.string(),
  descripcion: z.string().optional(),
})

const equipoSchema = z.object({
  dispositivo: z.string().min(1, "El dispositivo es requerido"),
  tipoDispositivo: z.string().min(1, "El tipo de dispositivo es requerido"),
  marca: z.string().optional(),
  color: z.string().optional(),
  imei: z.string().optional(),
  problemaReportado: z.string().min(1, "El problema es requerido"),
  accesorios: z.string().optional(),
  codigoAccesoDispositivo: z.string().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  fotos: z.array(fotoSchema).optional(),
  // Estado físico al recibirlo, igual que en POST /api/ordenes.
  danos: z.array(danoInputSchema).max(MAX_DANOS_POR_ORDEN, `Máximo ${MAX_DANOS_POR_ORDEN} daños por orden`).optional(),
  recepcionSinDanos: z.boolean().optional(),
})

const recepcionSchema = z.object({
  clienteId: z.string().min(1, "El cliente es requerido"),
  equipos: z.array(equipoSchema).min(2, "La recepcion multiple requiere al menos 2 equipos"),
  firmaCliente: z.string().optional(),
  firmaMime: z.string().optional(),
  terminosAceptados: z.boolean(),
  recibidoPorId: z.string().nullable().optional(),
  observaciones: z.string().optional(),
  telefonoContacto: z.string().optional(),
  // Una clave por envío: los reintentos de la cola offline reciben la recepción
  // ya creada (ver lib/idempotencia-alta.ts).
  idempotencyKey: z.string().max(100).nullable().optional(),
})

function generatePublicToken(): string {
  return randomBytes(16).toString("hex")
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth()
    if (auth.error) return auth.error

    const body = await request.json()
    // Antes que el plan y que cualquier validación: un reintento de una
    // recepción que ya se creó tiene que recibir esa recepción.
    return await conIdempotenciaDeAlta(
      {
        organizationId: auth.organizationId!,
        ambito: "recepcion",
        idempotencyKey: body?.idempotencyKey,
        resumen: (creada) => ({
          recepcion: { id: creada?.recepcion?.id },
          ordenes: Array.isArray(creada?.ordenes)
            ? creada.ordenes.map((o: any) => ({ id: o?.id, numeroOrden: o?.numeroOrden ?? o?.numero_orden }))
            : [],
        }),
      },
      () => crearRecepcion(request, auth, body)
    )
  } catch (error) {
    console.error("Error creating recepcion:", error)
    return NextResponse.json({ error: "Error al crear la recepcion" }, { status: 500 })
  }
}

async function crearRecepcion(
  request: Request,
  auth: Awaited<ReturnType<typeof requireAuth>>,
  body: unknown
): Promise<Response> {
  try {
    const { session, organizationId, userId, role } = auth

    // Gate de plan. hasPlanFeature aplica los overrides por organizacion.
    const hasFeature = await hasPlanFeature(organizationId!, FEATURE_KEY)
    if (!hasFeature) {
      return NextResponse.json(
        {
          error: "La recepcion de varios equipos esta disponible en el plan Profesional",
          code: "FEATURE_REQUIRED",
          feature: FEATURE_KEY,
        },
        { status: 403 },
      )
    }

    const data = recepcionSchema.parse(body)

    // Pre-chequeo del limite del plan para el bloque completo. El trigger
    // update_ordenes_count vuelve a validarlo dentro de la transaccion.
    const limitError = await enforcePlanLimit(organizationId!, "ordenes")
    if (limitError) return limitError

    // Validacion de IMEI por tipo, igual que en el alta clasica
    for (const equipo of data.equipos) {
      if (equipo.imei && equipo.imei.trim()) {
        const validaImei = await tipoValidaImei(organizationId!, equipo.tipoDispositivo)
        if (validaImei && !isValidImei(equipo.imei)) {
          return NextResponse.json(
            { error: `El IMEI de ${equipo.dispositivo} debe tener exactamente 15 digitos` },
            { status: 400 },
          )
        }
      }
    }

    // Estado físico de cada equipo: mismas reglas que el alta clásica, validadas
    // antes de la RPC para no quemar números de orden. La RPC lo registra en su
    // misma transacción, así que cualquier fallo ahí deshace la recepción entera.
    for (let i = 0; i < data.equipos.length; i++) {
      const equipo = data.equipos[i]
      const danos = equipo.danos ?? []
      if (danos.length > 0 && equipo.recepcionSinDanos === true) {
        return NextResponse.json(
          { error: `Equipo ${i + 1}: no podés marcar daños y «Sin daños visibles» a la vez` },
          { status: 400 },
        )
      }
      const validacion = validarDanosParaTipo(danos, equipo.tipoDispositivo)
      if (!validacion.ok) {
        return NextResponse.json({ error: `Equipo ${i + 1}: ${validacion.error}` }, { status: 400 })
      }
    }
    // select("*"): la columna puede no existir todavía en algunas bases; se lee tolerante.
    const { data: orgDanos } = await supabaseAdmin
      .from("organizations")
      .select("*")
      .eq("id", organizationId!)
      .single()
    const danosObligatorios =
      (orgDanos as { danos_recepcion_obligatorio?: boolean } | null)?.danos_recepcion_obligatorio === true
    if (danosObligatorios) {
      const faltante = data.equipos.findIndex(
        (equipo) => (equipo.danos ?? []).length === 0 && equipo.recepcionSinDanos !== true,
      )
      if (faltante !== -1) {
        return NextResponse.json(
          { error: `Equipo ${faltante + 1}: marcá los daños o «Sin daños visibles»` },
          { status: 400 },
        )
      }
    }

    // El cliente tiene que ser de esta organización: la RPC inserta con
    // service_role y no lo comprueba.
    const { data: cliente, error: clienteError } = await supabaseAdmin
      .from("clientes")
      .select("id")
      .eq("id", data.clienteId)
      .eq("organization_id", organizationId!)
      .maybeSingle()
    if (clienteError) throw clienteError
    if (!cliente) {
      return NextResponse.json({ error: "Cliente no encontrado" }, { status: 400 })
    }

    const sucursalId = await sucursalParaEscritura({
      role,
      organizationId: organizationId!,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    const recibidoPor = await resolveOperador(organizationId!, data.recibidoPorId, userId!)

    // Los tokens se generan aca para no depender de pgcrypto en la base
    const equiposRpc = data.equipos.map((equipo) => ({
      dispositivo: equipo.dispositivo,
      tipoDispositivo: equipo.tipoDispositivo,
      marca: equipo.marca ?? null,
      color: equipo.color ?? null,
      imei: equipo.imei ?? null,
      problemaReportado: equipo.problemaReportado,
      accesorios: equipo.accesorios ?? null,
      codigoAccesoDispositivo: equipo.codigoAccesoDispositivo ?? null,
      metadata: equipo.metadata ?? {},
      danos: equipo.danos ?? [],
      recepcionSinDanos: equipo.recepcionSinDanos === true,
      publicToken: generatePublicToken(),
    }))

    const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc("crear_recepcion_multiple", {
      p_organization_id: organizationId!,
      p_sucursal_id: sucursalId,
      p_cliente_id: data.clienteId,
      p_equipos: equiposRpc,
      p_firma_cliente: data.firmaCliente ?? null,
      p_firma_mime: data.firmaMime ?? null,
      p_terminos: data.terminosAceptados,
      p_recibido_por: recibidoPor,
      p_created_by: userId!,
      p_telefono_contacto: data.telefonoContacto ?? null,
      p_observaciones: data.observaciones ?? null,
    })

    if (rpcError) {
      if (isPlanLimitError(rpcError)) return planLimitErrorResponse(rpcError)
      console.error("Error en crear_recepcion_multiple:", rpcError)
      // Errores del estado físico (registrar_estado_fisico_recepcion, migración 410).
      if (typeof rpcError.message === "string" && rpcError.message.includes("DANOS_")) {
        const { status, error: mensaje } = mensajeErrorDanos(rpcError)
        return NextResponse.json({ error: mensaje }, { status })
      }
      return NextResponse.json({ error: "Error al crear la recepcion" }, { status: 500 })
    }

    // The first real order replaces the onboarding practice. A failure never
    // affects this order: the next real order retries.
    try {
      await deletePracticeData(organizationId!)
    } catch (err) {
      console.error("[practica] automatic deletion failed:", err)
    }

    const recepcion = rpcResult.recepcion as { id: string; numero: number; codigo: string }
    const ordenes = rpcResult.ordenes as Array<{
      id: string
      numeroOrden: number
      codigoOrden: string
      dispositivo: string
      publicToken: string
    }>

    // Fotos: fuera de la transaccion (son uploads a Storage). Best-effort, igual
    // que en el alta clasica: una foto que falla no invalida una recepcion firmada.
    for (let i = 0; i < data.equipos.length; i++) {
      const fotos = data.equipos[i].fotos
      const orden = ordenes[i]
      if (!fotos?.length || !orden) continue

      for (const foto of fotos) {
        try {
          const buffer = base64ToBuffer(foto.data)
          const { url, path } = await uploadOrderPhoto(organizationId!, orden.id, buffer, foto.mime)
          await supabaseAdmin.from("fotos_orden").insert({
            orden_id: orden.id,
            url,
            storage_path: path,
            mime: foto.mime,
            size: buffer.length,
            descripcion: foto.descripcion || null,
            tipo: "INGRESO",
          })
        } catch (fotoError) {
          console.error("Error uploading photo:", fotoError)
        }
      }
    }

    // Auditoria: el lote y cada orden
    const audit = createAuditLogger(organizationId!, userId!, request)
    await audit.create("recepciones", recepcion.id, {
      codigo: recepcion.codigo,
      cliente_id: data.clienteId,
      equipos: ordenes.length,
    })
    for (const orden of ordenes) {
      await audit.create("ordenes_servicio", orden.id, {
        numero_orden: orden.numeroOrden,
        dispositivo: orden.dispositivo,
        cliente_id: data.clienteId,
        recepcion_id: recepcion.id,
      })
    }

    // Timeline por orden, fire-and-forget
    void (async () => {
      try {
        await supabaseAdmin.from("orden_eventos").insert(
          ordenes.map((orden) => ({
            orden_id: orden.id,
            organization_id: organizationId!,
            tipo: "CAMBIO_ESTADO",
            estado_nuevo: "RECIBIDO",
            descripcion: `Orden creada en la recepcion ${recepcion.codigo}`,
            created_by: userId,
          })),
        )
      } catch (err) {
        console.error("Error inserting orden_eventos (recepcion):", err)
      }
    })()

    // Datos de la organizacion para el comprobante del lote y el WhatsApp
    // agrupado (ver components/ordenes/recepcion-creada-modal.tsx). Misma
    // consulta que app/api/ordenes/route.ts hace para el alta clasica,
    // recortada a los campos que el comprobante de recepcion realmente
    // renderiza (el logo va para la etiqueta del equipo).
    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("nombre, nombre_mostrar, telefono, direccion, comprobante_terminos, logo_url")
      .eq("id", organizationId!)
      .single()

    // Sin queueNotification a proposito: seria un mensaje por orden. El mensaje
    // agrupado lo dispara el modal de exito (ver el diseño, punto 8).
    return NextResponse.json(
      {
        // Mismo permiso que el resto de las respuestas con datos del cliente (416).
        ...conTelefonoSegunPermiso({ recepcion, ordenes }, await puedeVerTelefonoClientes(role, organizationId!)),
        organizationName: org?.nombre_mostrar || org?.nombre || null,
        organizationLogoUrl: org?.logo_url ?? null,
        organizationTelefono: org?.telefono ?? null,
        organizationDireccion: org?.direccion ?? null,
        organizationComprobanteTerminos: org?.comprobante_terminos ?? null,
      },
      { status: 201 },
    )
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0].message }, { status: 400 })
    }
    console.error("Error creating recepcion:", error)
    return NextResponse.json({ error: "Error al crear la recepcion" }, { status: 500 })
  }
}

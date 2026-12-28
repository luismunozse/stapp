import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getNextQuoteNumber } from "@/lib/counters"
import { randomBytes } from "crypto"
import { z } from "zod"
import { resolvePlantilla } from "@/lib/whatsapp/plantillas-catalog"
import { hasPlanFeature } from "@/lib/subscriptions"
import { stockDisponibleCatalogo } from "@/lib/catalogo/stock-disponible"
import { normalizarWhatsAppCatalogo, catalogoWhatsAppUrl } from "@/lib/catalogo/whatsapp"
import { rateLimitDb } from "@/lib/rate-limit-db"

// Topes por IP + catalogo. Una tienda detras de un mismo NAT (wifi del local)
// rara vez manda mas de 5 pedidos en 10 minutos; un script si.
const RATE_LIMIT_SHORT = { max: 5, windowSeconds: 10 * 60 }
const RATE_LIMIT_DAILY = { max: 20, windowSeconds: 24 * 60 * 60 }
// Pedidos abiertos (ENVIADA) por telefono. El tope existe para frenar el
// acaparamiento de stock, y la reserva vence a las 48 h por defecto: solo
// cuentan los pedidos de esa ventana, asi un cliente recurrente no queda
// bloqueado por dias por cotizaciones que el taller nunca contesto.
const MAX_OPEN_ORDERS_PER_PHONE = 3
const OPEN_ORDERS_WINDOW_HOURS = 48

/**
 * IP del comprador. x-vercel-forwarded-for lo pone el CDN y el cliente no lo
 * puede falsear; el primer salto de x-forwarded-for es solo el fallback (local /
 * otros hosts). Sin ninguna, "unknown" es su propia clave.
 */
function clientIp(req: Request): string {
  return (
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  )
}

function tooManyRequests(message: string, code: string, retryAfterSeconds: number) {
  return NextResponse.json(
    { error: message, code },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  )
}

const cotizarSchema = z.object({
  cliente: z.object({
    nombre: z.string().min(1).max(120),
    telefono: z.string().min(4).max(40),
    email: z.string().email().optional().or(z.literal("")),
  }),
  notas: z.string().max(1000).optional(),
  cuponCodigo: z.string().min(3).max(32).optional(),
  // Consent explícito requerido (compliance Ley 25.326 / GDPR-like).
  // Sin true acá, rechazamos la solicitud.
  consent: z.literal(true),
  items: z.array(z.object({
    itemId: z.string(),
    varianteId: z.string().nullable().optional(),
    cantidad: z.number().int().positive().max(9999),
    comentario: z.string().max(500).optional(),
    // Solo fotos subidas por /upload de este sistema: con cualquier URL, el
    // pedido metía links arbitrarios en la pantalla del taller.
    adjuntos: z.array(z.string().url().refine(esAdjuntoPropio, "Adjunto inválido")).max(5).optional(),
  })).min(1).max(50),
})

/** URL pública de una foto subida desde el catálogo (bucket catalogo, carpeta cotizacion-publica). */
function esAdjuntoPropio(url: string): boolean {
  try {
    const u = new URL(url)
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL
    if (base && u.origin !== new URL(base).origin) return false
    return /^\/storage\/v1\/object\/public\/catalogo\/[0-9a-f]{16}\/cotizacion-publica\/[\w.-]+$/.test(u.pathname)
  } catch {
    return false
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params

  if (!slug || !/^[a-z0-9]([a-z0-9-]{1,48}[a-z0-9])?$/.test(slug)) {
    return NextResponse.json({ error: "Slug inválido" }, { status: 400 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 })
  }

  const parsed = cotizarSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos", details: parsed.error.flatten() }, { status: 400 })
  }

  const data = parsed.data

  // 1. Validar catálogo activo
  const { data: config } = await supabaseAdmin
    .from("catalogo_config")
    .select("organization_id, activo, whatsapp, titulo, max_unidades_por_producto")
    .eq("slug", slug)
    .maybeSingle()

  if (!config || !config.activo) {
    return NextResponse.json({ error: "Catálogo no encontrado" }, { status: 404 })
  }

  // Tope de unidades por producto/variante (436). Se suma por clave: el mismo
  // producto en dos líneas cuenta junto. Sin tope, un solo pedido anónimo
  // reservaba todo el stock durante la vigencia de la reserva.
  const topeUnidades = Number(config.max_unidades_por_producto) || 20
  const unidadesPorClave = new Map<string, number>()
  for (const it of data.items) {
    const k = `${it.itemId}:${it.varianteId ?? ""}`
    unidadesPorClave.set(k, (unidadesPorClave.get(k) ?? 0) + it.cantidad)
  }
  if ([...unidadesPorClave.values()].some((n) => n > topeUnidades)) {
    return NextResponse.json(
      {
        error: `Podés pedir hasta ${topeUnidades} unidades de cada producto. Para más, escribile al taller.`,
        code: "MAX_UNIDADES",
      },
      { status: 400 },
    )
  }

  const organizationId = config.organization_id

  // Gate de plan: catálogos de orgs Free no reciben nuevas cotizaciones.
  // Chequeo público (sin auth) — corre ANTES de tocar el carrito para no
  // hacer ningún trabajo de cotización si el org no tiene la feature.
  const tieneCotizaciones = await hasPlanFeature(organizationId, "cotizaciones_online")
  if (!tieneCotizaciones) {
    return NextResponse.json(
      { error: "Este catálogo no está tomando solicitudes de presupuesto en este momento", code: "FEATURE_REQUIRED" },
      { status: 403 }
    )
  }

  // 2. Cargar items del carrito + validar existencia y stock
  const itemIds = Array.from(new Set(data.items.map((i) => i.itemId)))
  const { data: catalogItems, error: itemsErr } = await supabaseAdmin
    .from("catalogo_items")
    .select(`
      id, nombre, precio, stock, inventario_id, activo, tipo,
      inventario:inventario(id, stock, stock_reservado, deleted_at, nombre),
      variantes:catalogo_variantes(id, etiqueta, sku, precio, stock, activo)
    `)
    .in("id", itemIds)
    .eq("organization_id", organizationId)

  if (itemsErr) return NextResponse.json({ error: itemsErr.message }, { status: 500 })

  if (!catalogItems || catalogItems.length !== itemIds.length) {
    return NextResponse.json({ error: "Algunos productos ya no existen. Actualizá la página." }, { status: 400 })
  }

  const inactivos = catalogItems.filter((it) => !it.activo)
  if (inactivos.length > 0) {
    return NextResponse.json({ error: "Algunos productos ya no están disponibles. Actualizá la página." }, { status: 400 })
  }

  // Mapa para lookup rápido
  const itemMap = new Map(catalogItems.map((it: any) => [it.id, it]))

  // 3. Validar stock + variante + precio
  for (const cartItem of data.items) {
    const item: any = itemMap.get(cartItem.itemId)
    const variantesActivas: any[] = (item.variantes ?? []).filter((v: any) => v.activo)
    const tieneVariantes = variantesActivas.length > 0

    if (tieneVariantes && !cartItem.varianteId) {
      return NextResponse.json({
        error: `Falta elegir variante para "${item.nombre}"`,
      }, { status: 400 })
    }

    if (cartItem.varianteId) {
      const variante = variantesActivas.find((v) => v.id === cartItem.varianteId)
      if (!variante) {
        return NextResponse.json({
          error: `Variante no disponible para "${item.nombre}"`,
        }, { status: 400 })
      }
      const precioEfectivo = variante.precio != null ? Number(variante.precio) : item.precio
      if (precioEfectivo == null) {
        return NextResponse.json({
          error: `"${item.nombre} - ${variante.etiqueta}" requiere consulta de precio.`,
        }, { status: 400 })
      }
      if (variante.stock != null && variante.stock < cartItem.cantidad) {
        return NextResponse.json({
          error: `Stock insuficiente para "${item.nombre} - ${variante.etiqueta}" (disponible: ${variante.stock})`,
        }, { status: 409 })
      }
      continue
    }

    // Sin variantes: validar disponibilidad + precio del item base.
    // Disponibilidad = stock - stock_reservado sobre inventario: el chequeo
    // previo tiene que mirar lo mismo que el storefront y lo mismo que la RPC,
    // o el comprador ve "disponible" y recién falla al confirmar.
    const stockReal = stockDisponibleCatalogo(item)
    if (stockReal != null && stockReal < cartItem.cantidad) {
      return NextResponse.json({
        error: `Stock insuficiente para "${item.nombre}" (disponible: ${stockReal})`,
      }, { status: 409 })
    }
    if (item.precio == null) {
      return NextResponse.json({
        error: `"${item.nombre}" requiere consulta de precio. Contactá directamente.`,
      }, { status: 400 })
    }
  }

  // Rate limit por IP + catalogo. Cuenta PEDIDOS, no intentos: corre despues de
  // validar el cuerpo, el plan y el stock (un comprador que reintenta tras un
  // 400/409 no gasta cupo) y ANTES de cualquier escritura (cliente, numero de
  // cotizacion, RPC). Primero la ventana corta; la diaria solo se incrementa si
  // la corta paso. Falla abierto: ver lib/rate-limit-db.ts.
  const ip = clientIp(req)
  const okShort = await rateLimitDb(
    `cotizar:short:${slug}:${ip}`, RATE_LIMIT_SHORT.max, RATE_LIMIT_SHORT.windowSeconds,
  )
  if (!okShort) {
    return tooManyRequests(
      "Enviaste muchas solicitudes seguidas. Esperá unos minutos y volvé a intentar.",
      "RATE_LIMITED",
      RATE_LIMIT_SHORT.windowSeconds,
    )
  }
  const okDaily = await rateLimitDb(
    `cotizar:day:${slug}:${ip}`, RATE_LIMIT_DAILY.max, RATE_LIMIT_DAILY.windowSeconds,
  )
  if (!okDaily) {
    return tooManyRequests(
      "Llegaste al máximo de pedidos por hoy desde esta conexión. Probá mañana o escribile al taller por WhatsApp.",
      "RATE_LIMITED",
      RATE_LIMIT_DAILY.windowSeconds,
    )
  }

  // 5. Cliente: buscar por teléfono dentro de la org, o crear.
  // SEGURIDAD: flujo público anónimo. NO sobrescribimos nombre/email de un
  // cliente existente (un atacante con un teléfono conocido podría pisar
  // los datos de contacto del cliente real). Si difieren, loggeamos para
  // que el admin pueda revisar/mergear manualmente. La cotización guarda
  // el snapshot del nombre que el visitante envió (ver paso 6+).
  const telefonoNorm = data.cliente.telefono.trim()
  const nombreNuevo = data.cliente.nombre.trim()
  const emailNuevo = data.cliente.email?.trim() || null

  // Varios clientes pueden compartir teléfono: el pedido va al que se llama
  // igual y, si ninguno coincide, al más antiguo.
  const { data: clientesConTelefono, error: clientesError } = await supabaseAdmin
    .from("clientes")
    .select("id, nombre, email")
    .eq("organization_id", organizationId)
    .eq("telefono", telefonoNorm)
    .order("created_at", { ascending: true })
    .limit(50)
  // Seguir sin saber si existe cargaría un cliente repetido por cada pedido.
  if (clientesError) {
    console.error("Error buscando cliente por teléfono:", clientesError)
    return NextResponse.json({ error: "Error al buscar el cliente" }, { status: 500 })
  }
  const mismoNombre = (nombre: string | null) =>
    (nombre ?? "").trim().toLowerCase() === nombreNuevo.toLowerCase()
  const clienteExistente =
    clientesConTelefono?.find((c) => mismoNombre(c.nombre)) ?? clientesConTelefono?.[0]

  let clienteId: string
  if (clienteExistente) {
    clienteId = clienteExistente.id

    // Tope de pedidos abiertos por telefono, sumando a todos los clientes que lo
    // comparten: si no, cambiar el nombre alcanzaria para saltearlo (match exacto, igual que
    // arriba: el telefono se guarda sin normalizar, asi que "11 2233" y
    // "112233" cuentan como clientes distintos — limitacion conocida). Corre
    // antes de tomar numero y de tocar el stock. Un cliente nuevo no tiene
    // pedidos, por eso solo se chequea en esta rama.
    const desde = new Date(Date.now() - OPEN_ORDERS_WINDOW_HOURS * 60 * 60 * 1000).toISOString()
    const { count: abiertos } = await supabaseAdmin
      .from("cotizaciones")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .in("cliente_id", clientesConTelefono!.map((c) => c.id))
      .eq("origen", "CATALOGO_PUBLICO")
      .eq("estado", "ENVIADA")
      .is("deleted_at", null)
      .gte("created_at", desde)
    if ((abiertos ?? 0) >= MAX_OPEN_ORDERS_PER_PHONE) {
      return tooManyRequests(
        "Ya tenés pedidos pendientes con este teléfono. El taller se va a comunicar con vos para coordinarlos antes de recibir uno nuevo.",
        "OPEN_ORDERS_LIMIT",
        60 * 60,
      )
    }
    const nameDiff = nombreNuevo && nombreNuevo !== clienteExistente.nombre
    const emailDiff = emailNuevo && emailNuevo !== clienteExistente.email
    if (nameDiff || emailDiff) {
      console.warn("[catalogo/cotizar] cliente existente con datos distintos — no se sobreescribe", {
        clienteId,
        organizationId,
        telefonoSuffix: telefonoNorm.slice(-4),
        nameDiff,
        emailDiff,
      })
    }
  } else {
    const { data: nuevoCliente, error: clienteErr } = await supabaseAdmin
      .from("clientes")
      .insert({
        organization_id: organizationId,
        nombre: nombreNuevo,
        telefono: telefonoNorm,
        email: emailNuevo,
      })
      .select("id")
      .single()

    if (clienteErr || !nuevoCliente) {
      console.error("Error creando cliente:", clienteErr)
      return NextResponse.json({ error: "Error al crear cliente" }, { status: 500 })
    }
    clienteId = nuevoCliente.id
  }

  // 6. Calcular totales
  const itemsCalculados = data.items.map((cartItem) => {
    const item: any = itemMap.get(cartItem.itemId)
    const variantesActivas: any[] = (item.variantes ?? []).filter((v: any) => v.activo)
    const variante = cartItem.varianteId
      ? variantesActivas.find((v) => v.id === cartItem.varianteId)
      : null
    const precioUnitario = variante?.precio != null
      ? Number(variante.precio)
      : Number(item.precio)
    const subtotal = precioUnitario * cartItem.cantidad
    const descripcion = variante
      ? `${item.nombre} — ${variante.etiqueta}`
      : item.nombre
    return {
      catalogoItemId: item.id,
      inventarioId: item.inventario_id,
      varianteId: variante?.id ?? null,
      varianteEtiqueta: variante?.etiqueta ?? null,
      descripcion,
      cantidad: cartItem.cantidad,
      precioUnitario,
      subtotal,
      comentarioCliente: cartItem.comentario?.trim() || null,
      adjuntos: cartItem.adjuntos ?? [],
    }
  })

  const subtotal = itemsCalculados.reduce((s, i) => s + i.subtotal, 0)
  const iva = 0

  // 7. Crear cotización + reservar stock + CONSUMIR cupón + items + abandono
  // en una sola transacción (RPC plpgsql). El cupón se consume DENTRO de la RPC
  // (fix ERR-02): si cualquier paso falla, el incremento de usos_actuales
  // rollbackea solo — nunca queda un cupón consumido sin cotización. La RPC
  // valida el cupón, calcula descuento + total y los devuelve.
  // El numero se toma lo mas tarde posible: todo rechazo previo (rate limit,
  // pedidos abiertos, stock, cliente) ya salio sin gastarlo. Si la RPC falla
  // despues (P0003 stock / P0004 cupon por carrera), el hueco queda: el contador
  // vive fuera de la transaccion de la RPC.
  const numeroCotizacion = await getNextQuoteNumber(organizationId)
  const publicToken = randomBytes(16).toString("hex")

  const { data: rpcResult, error: rpcErr } = await supabaseAdmin.rpc("crear_cotizacion_publica_atomica", {
    p_cotizacion: {
      organization_id: organizationId,
      cliente_id: clienteId,
      numero_cotizacion: numeroCotizacion,
      public_token: publicToken,
      notas: data.notas?.trim() || "Solicitud desde catálogo público",
      subtotal,
      iva,
      cupon_codigo: data.cuponCodigo ? data.cuponCodigo.toUpperCase() : null,
    },
    p_items: itemsCalculados.map((i) => ({
      descripcion: i.descripcion,
      cantidad: i.cantidad,
      precio_unitario: i.precioUnitario,
      subtotal: i.subtotal,
      inventario_id: i.inventarioId,
      catalogo_item_id: i.catalogoItemId,
      comentario_cliente: i.comentarioCliente,
      adjuntos: i.adjuntos,
      variante_id: i.varianteId,
      variante_etiqueta: i.varianteEtiqueta,
    })),
    p_stock_items: data.items.map((i) => ({
      item_id: i.itemId,
      variante_id: i.varianteId ?? null,
      cantidad: i.cantidad,
    })),
    p_telefono: telefonoNorm,
  })

  if (rpcErr || !rpcResult?.ok) {
    console.error("Error en crear_cotizacion_publica_atomica:", rpcErr)
    // Toda la transacción (stock + cupón + cotización) rollbackeó. No hay nada
    // que revertir a mano. P0003 = stock insuficiente, P0004 = cupón inválido.
    let status = 500
    let msg = "Error al crear el presupuesto"
    if (rpcErr?.code === "P0003") {
      status = 409
      msg = rpcErr.message
    } else if (rpcErr?.code === "P0004") {
      status = 400
      msg = rpcErr.message
    }
    return NextResponse.json({ error: msg }, { status })
  }

  // La RPC ya consumió el cupón y calculó descuento + total atómicamente.
  const total = Number(rpcResult.total) || 0
  const cuponCodigoAplicado = (rpcResult.cupon_codigo as string | null) ?? null
  const cuponDescuento = Number(rpcResult.cupon_descuento) || 0

  const cotizacion = {
    id: rpcResult.cotizacion_id as string,
    public_token: publicToken,
    numero_cotizacion: numeroCotizacion,
  }

  // 10. Notificar a los ADMIN de la org (in-app)
  try {
    const { data: orgAdmins } = await supabaseAdmin
      .from("users")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("rol", "ADMIN")

    if (orgAdmins && orgAdmins.length > 0) {
      const totalCount = data.items.reduce((s, i) => s + i.cantidad, 0)
      const body =
        `${data.cliente.nombre.trim()} solicitó ${totalCount} producto${totalCount > 1 ? "s" : ""} ` +
        `por $${total.toLocaleString("es-AR")}. Tel: ${telefonoNorm}`

      await supabaseAdmin.from("user_notifications").insert(
        orgAdmins.map((u) => ({
          organization_id: organizationId,
          user_id: u.id,
          title: "Nuevo pedido desde el catálogo",
          body,
          type: "CATALOGO_SOLICITUD",
          icon: "shopping-cart",
          action_url: `/catalogo?tab=pedidos&pedido=${cotizacion.id}`,
          cliente_id: clienteId,
        }))
      )
    }
  } catch (err) {
    console.error("Error notificando solicitud catálogo:", err)
    // No bloqueante — la cotización ya se creó
  }

  // 11. Hybrid: armar wa.me URL al WhatsApp del taller con resumen para que
  // el cliente lo "envíe" desde su WhatsApp. Refuerza que el taller reciba la
  // solicitud en su canal habitual y abra contacto directo con el cliente.
  let whatsappTallerUrl: string | null = null
  const { data: orgRow } = config.whatsapp
    ? await supabaseAdmin
        .from("organizations")
        .select("plantillas_whatsapp, pais")
        .eq("id", organizationId)
        .maybeSingle()
    : { data: null }
  // Número crudo → con código de país. Si no es entregable no hay link: la
  // cotización ya está guardada y el taller la ve en el panel.
  const numeroTaller = normalizarWhatsAppCatalogo(config.whatsapp, orgRow?.pais as string | null | undefined)
  if (numeroTaller) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || ""
    const linkPublico = appUrl
      ? `${appUrl}/cotizacion/${cotizacion.public_token}`
      : `/cotizacion/${cotizacion.public_token}`
    const tallerNombre = config.titulo || ""
    const itemsResumen = itemsCalculados
      .slice(0, 8)
      .map((i) => `• ${i.cantidad}× ${i.descripcion}`)
      .join("\n")
    const restantes =
      itemsCalculados.length > 8 ? `\n…y ${itemsCalculados.length - 8} más` : ""
    const cuponLinea = cuponCodigoAplicado
      ? `\nCupón: ${cuponCodigoAplicado} (− $${cuponDescuento.toLocaleString("es-AR")})`
      : ""

    // Plantillas custom de la org (override sobre defaultText del catálogo).
    const orgPlantillas = (orgRow?.plantillas_whatsapp as Record<string, string> | null) ?? null

    const msg = resolvePlantilla(
      "catalogo_solicitud_taller",
      {
        taller: tallerNombre,
        numero_cotizacion: String(cotizacion.numero_cotizacion),
        cliente: data.cliente.nombre.trim(),
        telefono: telefonoNorm,
        items: `${itemsResumen}${restantes}`,
        total: `$${total.toLocaleString("es-AR")}`,
        linea_cupon: cuponLinea,
        link_publico: linkPublico,
      },
      orgPlantillas,
    )
    whatsappTallerUrl = catalogoWhatsAppUrl(numeroTaller, msg)
  }

  return NextResponse.json({
    cotizacionToken: cotizacion.public_token,
    numeroCotizacion: cotizacion.numero_cotizacion,
    url: `/cotizacion/${cotizacion.public_token}`,
    whatsappTallerUrl,
  }, { status: 201 })
}

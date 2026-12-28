import { NextResponse } from "next/server"
import { requirePosAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { cargarConfigMoneda, resolverTipoCambio } from "@/lib/currency/tipo-cambio.server"
import { calcularTotalesMultimoneda } from "@/lib/currency/convert"
import { resolverLineasDivisa, type ItemCatalogoVenta } from "@/lib/currency/venta-divisa"
import type { ConfigMoneda } from "@/lib/currency/config-moneda"
import type { ResultadoTipoCambio } from "@/lib/currency/tipo-cambio"
import { formatCurrencyValue } from "@/lib/currency"
import { cargarPedidoParaVenta, type PedidoParaVenta } from "@/lib/catalogo/pedido-para-venta"
import { createAuditLogger } from "@/lib/audit"
import { emitWebhookEvent } from "@/lib/webhooks/dispatcher"
import { despuesDeResponder } from "@/lib/despues-de-responder"
import { formatVenta } from "@/lib/db-utils"
import { conTelefonoSegunPermiso, puedeVerTelefonoClientes } from "@/lib/telefono-cliente"
import { resolverDestinoVenta, getNombreSucursal } from "@/lib/sucursal"
import { getRecargosMetodo } from "@/lib/recargos"
import { bloqueoCajaCerrada } from "@/lib/caja/sesion-abierta"
import {
  calcularTotalesVenta,
  conciliarPagos,
  condicionDeCobro,
  lineaConRecargo,
  type DescuentoConfig,
  type FiscalConfig,
  type IvaRegimen,
} from "@/lib/ventas/totales"
import { resolveOperador } from "@/lib/operadores"
import { z } from "zod"
import { getIvaGeneral } from "@/lib/countries"
import { prepararFiltrosListado } from "@/lib/ventas/filtros-listado"

const METODOS_PAGO = [
  "EFECTIVO", "TRANSFERENCIA", "TARJETA", "TARJETA_DEBITO", "TARJETA_CREDITO",
  "MERCADOPAGO", "CUENTA_CORRIENTE", "OTRO",
] as const

const itemSchema = z.object({
  inventarioId: z.string().nullable().optional(),
  descripcion: z.string().min(1, "La descripción es requerida"),
  cantidad: z.number().int().positive("La cantidad debe ser mayor a 0"),
  precioUnitario: z.number().positive("El precio debe ser mayor a 0"),
  diasGarantia: z.number().int().min(0).default(0),
  descuento: z.number().min(0).default(0),
  tipoDescuento: z.enum(["MONTO", "PORCENTAJE"]).default("MONTO"),
  porcentajeDescuento: z.number().min(0).max(100).default(0),
  serieIds: z.array(z.string()).optional(),
  costo: z.number().min(0).nullable().optional(),
  // Precio en la divisa del ítem (el cajero lo editó). La moneda la decide el servidor.
  precioOrigen: z.number().positive().optional(),
})

const ventaSchema = z.object({
  clienteId: z.string().nullable().optional(),
  clienteNombre: z.string().min(1, "El nombre del cliente es requerido"),
  clienteTelefono: z.string().nullable().optional(),
  items: z.array(itemSchema).min(1, "Debe agregar al menos un item"),
  descuento: z.number().min(0).default(0),
  tipoDescuento: z.enum(["MONTO", "PORCENTAJE"]).default("MONTO"),
  porcentajeDescuento: z.number().min(0).max(100).default(0),
  metodoPago: z.enum(METODOS_PAGO),
  observaciones: z.string().nullable().optional(),
  cuotas: z.number().int().min(1).nullable().optional(),
  recargoPorcentaje: z.number().min(0).nullable().optional(),
  montoOriginal: z.number().positive().nullable().optional(),
  numeroReferencia: z.string().nullable().optional(),
  descuentoMotivo: z.string().nullable().optional(),
  pagosParcial: z.boolean().optional(),
  idempotencyKey: z.string().max(100).nullable().optional(),
  pagos: z.array(z.object({
    // Antes z.string(): un método inexistente llegaba al SQL y fallaba el cast
    // al enum con un 400 críptico.
    metodo: z.enum(METODOS_PAGO),
    monto: z.number().positive(),
    referencia: z.string().nullable().optional(),
    cuotas: z.number().int().min(1).nullable().optional(),
    recargo: z.number().min(0).nullable().optional(),
    montoOriginal: z.number().positive().nullable().optional(),
    costoFinanciero: z.number().min(0).nullable().optional(),
  })).optional(),
  vendedorId: z.string().nullable().optional(),
  // Cotización con la que el POS armó el total; solo importa si hay líneas en divisa.
  tipoCambio: z.number().nullable().optional(),
  // Pedido del catálogo que se cobra en el POS: la venta suelta su reserva en la
  // misma transacción (convertir_cotizacion_venta_atomica) y lo marca cobrado.
  cotizacionId: z.string().min(1).nullable().optional(),
})

export async function GET(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requirePosAccess()
    if (error) return error

    const { searchParams } = new URL(request.url)

    // El POS se recargó con un cobro en vuelo: pregunta si esa venta llegó a registrarse.
    const idempotencyKey = searchParams.get("idempotencyKey")
    if (idempotencyKey) {
      const existente = await ventaIdempotente(organizationId!, idempotencyKey, role)
      return NextResponse.json({ venta: existente ? await existente.json() : null })
    }

    // Paginación
    const page = parseInt(searchParams.get("page") || "1")
    const limit = Math.min(parseInt(searchParams.get("limit") || "20"), 100)
    const offset = (page - 1) * limit

    // Sorting
    const sortByParam = searchParams.get("sortBy") || "createdAt"
    const sortMap: Record<string, string> = {
      createdAt: "created_at",
      numeroVenta: "numero_venta",
      clienteNombre: "cliente_nombre",
      total: "total",
    }
    const sortBy = sortMap[sortByParam] || "created_at"
    const sortOrder = searchParams.get("sortOrder") === "asc"

    let query = supabaseAdmin
      .from("ventas")
      .select(`
        *,
        clientes (*),
        users:vendedor_id (
          id,
          nombre
        ),
        items_venta (
          *,
          inventario (*)
        ),
        garantias_venta (*),
        pagos_venta (*),
        devoluciones_venta (*, items_devolucion(*))
      `, { count: "exact" })
      .eq("organization_id", organizationId!)
      .order(sortBy, { ascending: sortOrder })

    const filtros = await prepararFiltrosListado(searchParams, {
      organizationId: organizationId!,
      userId: userId!,
      role,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    query = filtros.aplicar(query)
    const verTelefono = filtros.verTelefono

    // Aplicar paginación
    query = query.range(offset, offset + limit - 1)

    const { data: ventas, error: dbError, count } = await query

    if (dbError) {
      throw dbError
    }

    // Transformar datos para el frontend
    const ventasFormatted = conTelefonoSegunPermiso(ventas?.map(formatVenta) || [], verTelefono)

    return NextResponse.json({
      data: ventasFormatted,
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
    })
  } catch (error) {
    console.error("Error fetching ventas:", error)
    return NextResponse.json(
      { error: "Error al obtener ventas" },
      { status: 500 }
    )
  }
}

/**
 * La venta ya registrada con esa clave de idempotencia, como la devuelve un alta (201), o null si
 * no hay ninguna visible todavía.
 */
async function ventaIdempotente(
  organizationId: string,
  idempotencyKey: string,
  role: string | null | undefined,
): Promise<NextResponse | null> {
  const { data: existente } = await supabaseAdmin
    .from("ventas")
    .select(`
      *,
      clientes (*),
      users:vendedor_id (id, nombre),
      items_venta (*, inventario (*)),
      garantias_venta (*),
      pagos_venta (*),
      devoluciones_venta (*, items_devolucion(*))
    `)
    .eq("organization_id", organizationId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle()
  if (!existente) return null

  const { data: org } = await supabaseAdmin
    .from("organizations")
    .select("nombre, nombre_mostrar")
    .eq("id", organizationId)
    .single()
  return NextResponse.json({
    ...conTelefonoSegunPermiso(formatVenta(existente), await puedeVerTelefonoClientes(role, organizationId)),
    organizationName: org?.nombre_mostrar || org?.nombre || null,
  }, { status: 201 })
}

export async function POST(request: Request) {
  try {
    const { error, organizationId, userId, role, session, tecnicosOperanPos } = await requirePosAccess()
    if (error) return error

    const body = await request.json()
    const data = ventaSchema.parse(body)

    // Cobrar un pedido del catálogo: solo ADMIN (mismo permiso que convertir una
    // cotización) y solo un pedido vigente sin venta.
    let pedido: PedidoParaVenta | null = null
    if (data.cotizacionId) {
      if (role !== "ADMIN") {
        return NextResponse.json(
          { error: "Solo un administrador puede cobrar pedidos del catálogo" },
          { status: 403 }
        )
      }
      // Antes que nada el reintento: con la venta ya hecha el pedido figura cobrado y
      // el cajero recibía un error en vez de su venta.
      if (data.idempotencyKey) {
        const existente = await ventaIdempotente(organizationId!, data.idempotencyKey, role)
        if (existente) return existente
      }
      const resultado = await cargarPedidoParaVenta(organizationId!, data.cotizacionId)
      if (!resultado.ok) return NextResponse.json({ error: resultado.error }, { status: resultado.status })
      pedido = resultado.pedido
    }

    // El cliente tiene que ser de la organización (también lo controla
    // crear_venta_atomica desde la migración 332): si no, la deuda o el saldo
    // a favor se movían en la cuenta de un cliente ajeno.
    if (data.clienteId) {
      const { data: cliente } = await supabaseAdmin
        .from("clientes")
        .select("id")
        .eq("id", data.clienteId)
        .eq("organization_id", organizationId!)
        .maybeSingle()
      if (!cliente) {
        return NextResponse.json({ error: "Cliente no encontrado" }, { status: 400 })
      }
    }

    // "Saldo a favor" (CUENTA_CORRIENTE) descuenta de la cuenta del cliente:
    // sin cliente la venta quedaba cobrada sin descontar nada de ningún lado.
    const usaSaldoAFavor =
      (data.pagos ?? []).some((p) => p.metodo === "CUENTA_CORRIENTE") ||
      (!data.pagos?.length && !data.pagosParcial && data.metodoPago === "CUENTA_CORRIENTE")
    if (usaSaldoAFavor && !data.clienteId) {
      return NextResponse.json(
        { error: "Para cobrar con saldo a favor la venta tiene que tener un cliente" },
        { status: 400 }
      )
    }

    // Precio efectivo por método de pago: el método-condición (pago de mayor monto)
    // fija un factor que sube el precio de venta (ingreso real, no recargo bancario).
    const recargosMetodo = await getRecargosMetodo(organizationId!)
    const parcial = !!data.pagosParcial
    const cobro = condicionDeCobro(data.pagos, data.metodoPago, parcial, recargosMetodo)

    // Config fiscal de la organización (IVA + redondeo). select("*") es defensivo:
    // si las columnas no existen aún (migración 229 sin aplicar) quedan undefined
    // → régimen EXENTO, sin cambio de comportamiento (sin hazard de orden de deploy).
    const { data: orgFiscal } = await supabaseAdmin
      .from("organizations")
      .select("*")
      .eq("id", organizationId!)
      .single()
    const ivaRegimen: string = orgFiscal?.iva_regimen ?? "EXENTO"
    // iva_tasa en NULL significa "sin tasa propia: usar la del pais"
    // (migracion 310). Con regimen EXENTO no se aplica ninguna igual.
    const ivaTasa = Number(orgFiscal?.iva_tasa ?? getIvaGeneral(orgFiscal?.pais))
    const fiscal: FiscalConfig = {
      regimen: ivaRegimen as IvaRegimen,
      tasa: ivaTasa,
      redondeoEfectivo: Number(orgFiscal?.redondeo_efectivo ?? 0),
    }

    // Totales con la misma función que muestra el POS (lib/ventas/totales.ts).
    // Convención: venta.subtotal = bruto (Σ cantidad×precio); venta.descuento =
    // descuento total (por línea + global); venta.total = bruto − descuento,
    // más IVA aditivo y redondeo de efectivo.
    const descuentoGlobal: DescuentoConfig =
      data.tipoDescuento === "PORCENTAJE"
        ? { tipo: "PORCENTAJE", valor: data.porcentajeDescuento }
        : { tipo: "MONTO", valor: data.descuento }

    // Ítems del catálogo con precio en divisa: la moneda sale de inventario, nunca del request.
    const catalogo = new Map<string, ItemCatalogoVenta>()
    const idsInventario = [...new Set(data.items.map((i) => i.inventarioId).filter((x): x is string => !!x))]
    if (idsInventario.length > 0) {
      const { data: filasInv, error: invError } = await supabaseAdmin
        .from("inventario")
        .select("id, nombre, moneda, precio_venta, precio_compra")
        .in("id", idsInventario)
        .eq("organization_id", organizationId!)
      // 42703: columna moneda inexistente (migración 365 sin aplicar) → todo local.
      if (invError && (invError as { code?: string }).code !== "42703") throw invError
      if (!invError) {
        const filas = (Array.isArray(filasInv) ? filasInv : filasInv ? [filasInv] : []) as Array<{
          id: string; nombre: string; moneda: "USD" | "EUR" | null; precio_venta: unknown; precio_compra: unknown
        }>
        for (const f of filas) {
          if (f.moneda == null) continue
          catalogo.set(f.id, {
            id: f.id,
            nombre: f.nombre,
            moneda: f.moneda,
            precioVenta: Number(f.precio_venta),
            precioCompra: f.precio_compra == null ? null : Number(f.precio_compra),
          })
        }
      }
    }

    // Tasa de IVA propia de cada producto (migración 451). Va en su propio select: si la
    // columna no existe todavía (42703) no se pierde la lógica de moneda de arriba y la
    // venta sale a la tasa del negocio. El body nunca la aporta.
    const tasaProducto = new Map<string, number>()
    if (idsInventario.length > 0) {
      const { data: filasTasa, error: tasaError } = await supabaseAdmin
        .from("inventario")
        .select("id, iva_tasa")
        .in("id", idsInventario)
        .eq("organization_id", organizationId!)
      if (tasaError && (tasaError as { code?: string }).code !== "42703") throw tasaError
      if (!tasaError) {
        const filas = (Array.isArray(filasTasa) ? filasTasa : filasTasa ? [filasTasa] : []) as Array<{
          id: string; iva_tasa: unknown
        }>
        for (const f of filas) {
          if (f.iva_tasa != null) tasaProducto.set(f.id, Number(f.iva_tasa))
        }
      }
    }
    // Línea de producto: su tasa o la del negocio; línea libre: la del negocio.
    const itemsConTasa = data.items.map((it) => ({
      ...it,
      ivaTasa: (it.inventarioId ? tasaProducto.get(it.inventarioId) : undefined) ?? ivaTasa,
    }))

    let configMoneda: ConfigMoneda | null = null
    let tc: ResultadoTipoCambio | null = null
    let divisa: Extract<ReturnType<typeof resolverLineasDivisa>, { ok: true }> | null = null
    if (catalogo.size > 0) {
      // Reintento idempotente de una venta ya registrada: se devuelve la original antes de
      // mirar la cotización o la divisa, que pueden haber cambiado desde que se cobró (si no,
      // el reintento recibía un 409 por una venta que ya existe).
      if (data.idempotencyKey) {
        const existente = await ventaIdempotente(organizationId!, data.idempotencyKey, role)
        if (existente) return existente
      }
      // Ids de las líneas del request cuyo producto tiene precio en divisa: el POS los usa para
      // avisar de una línea que agregó como local y que mientras tanto pasó a divisa.
      const inventarioIdsEnDivisa = [...catalogo.keys()]
      configMoneda = (await cargarConfigMoneda(organizationId!)).config
      tc = await resolverTipoCambio(organizationId!)
      const r = resolverLineasDivisa({ lineas: data.items, catalogo, config: configMoneda, tc })
      if (!r.ok) {
        return NextResponse.json(
          { error: r.mensaje, code: "DIVISA_NO_DISPONIBLE", motivo: r.motivo, inventarioIdsEnDivisa },
          { status: 409 }
        )
      }
      if (r.tipoCambio != null && tc.disponible && data.tipoCambio !== tc.valor) {
        const nueva = formatCurrencyValue(tc.valor, configMoneda.monedaLocal)
        const anterior = data.tipoCambio ?? null
        return NextResponse.json(
          {
            error:
              anterior != null
                ? `La cotización cambió de ${formatCurrencyValue(anterior, configMoneda.monedaLocal)} a ${nueva}. Revisá el total y confirmá de nuevo.`
                : `La venta necesita la cotización vigente (${nueva}). Revisá el total y confirmá de nuevo.`,
            code: "COTIZACION_CAMBIO",
            anterior,
            nueva: tc,
            inventarioIdsEnDivisa,
          },
          { status: 409 }
        )
      }
      divisa = r
    }

    const convertida =
      divisa && configMoneda
        ? calcularTotalesMultimoneda({
            lineas: itemsConTasa.map((it, i) => ({
              ...it,
              moneda: divisa.lineas[i]?.moneda ?? null,
              precioOrigen: divisa.lineas[i]?.precioOrigen ?? null,
            })),
            tipoCambio: divisa.tipoCambio,
            redondeoConversion: configMoneda.redondeoConversion,
            monedaLocal: configMoneda.monedaLocal,
            global: descuentoGlobal,
            fiscal,
            roundCash: cobro.efectivo,
            factor: cobro.factor,
          })
        : null
    const lineasVenta = convertida ? convertida.lineas : itemsConTasa
    const totales = convertida
      ? convertida.totales
      : calcularTotalesVenta(itemsConTasa, descuentoGlobal, fiscal, cobro.efectivo, cobro.factor)
    const subtotal = totales.subtotal
    const descuentoMonto = totales.descuentoTotal
    const total = totales.total
    const ivaNeto = totales.neto
    const ivaMonto = totales.iva
    const redondeoMonto = totales.redondeo
    const fiscalActivo = ivaRegimen !== "EXENTO" || redondeoMonto !== 0

    // Pagos contra el total, al centavo. Los que cubren el total con hasta un
    // centavo de diferencia se ajustan para sumar exacto: si no, el SQL deja
    // $0,01 de deuda en la cuenta del cliente (o rechaza la venta sin cliente).
    const conciliacion = conciliarPagos(data.pagos ?? [], total, parcial)

    // Una venta con saldo pendiente requiere un cliente
    if (conciliacion.saldoPendiente > 0 && !data.clienteId) {
      return NextResponse.json(
        { error: "Para una venta a cuenta corriente (sin cobro total) tenés que seleccionar un cliente." },
        { status: 400 }
      )
    }
    if (conciliacion.error) {
      return NextResponse.json({ error: conciliacion.error }, { status: 400 })
    }

    // Preparar items para la función atómica. Precio y descuento se persisten
    // con el factor del método aplicado (precio efectivo = ingreso real), así
    // cada línea suma lo mismo que el total de la venta.
    const pItems = data.items.map((item, i) => {
      const linea = lineaConRecargo(lineasVenta[i], cobro.factor)
      const enDivisa = divisa?.lineas[i] ?? null
      return {
        inventarioId: item.inventarioId || null,
        descripcion: item.descripcion,
        cantidad: item.cantidad,
        precioUnitario: linea.precioUnitario,
        diasGarantia: item.diasGarantia,
        descuento: linea.descuento,
        ivaTasa: itemsConTasa[i].ivaTasa,
        tipoDescuento: item.tipoDescuento,
        porcentajeDescuento: item.porcentajeDescuento,
        ...(item.serieIds && item.serieIds.length > 0 && { serieIds: item.serieIds }),
        ...(enDivisa
          ? {
              monedaOrigen: enDivisa.moneda,
              precioOrigen: enDivisa.precioOrigen,
              tipoCambio: divisa!.tipoCambio,
              tipoCambioFuente: tc && tc.disponible ? tc.fuente : null,
              costoUnitario: enDivisa.costoLocal,
            }
          : item.costo != null && { costo: item.costo }),
      }
    })

    // Resolver sucursal + deposito concretos para la escritura (no-ADMIN: la
    // suya; ADMIN: según cookie, fallback a principal). Mismo helper que usan
    // los endpoints de lectura del POS (scope=venta) para que nunca diverjan
    // sobre qué depósito descuenta la venta.
    const destinoVenta = await resolverDestinoVenta({
      role,
      organizationId: organizationId!,
      userSucursalId: session!.user.sucursalId ?? null,
    })
    const sucursalId = destinoVenta.sucursalId
    const resolvedDepositoId = destinoVenta.depositoId

    // Exigir caja abierta (migración 450, opt-in de la org). La sesión tiene que
    // estar abierta en la sucursal donde cae la venta: es la que la va a arquear.
    // Si la consulta falla no se vende: con el interruptor prendido, una venta sin
    // caja es justo lo que la org pidió evitar.
    const cajaCerrada = await bloqueoCajaCerrada(
      organizationId!,
      sucursalId,
      orgFiscal?.pos_exige_caja_abierta === true
    )
    if (cajaCerrada) {
      // Reintento de una venta que ya entró mientras la caja estaba abierta:
      // se devuelve esa venta, no un rechazo por algo que ya pasó.
      if (data.idempotencyKey) {
        const existente = await ventaIdempotente(organizationId!, data.idempotencyKey, role)
        if (existente) return existente
      }
      return cajaCerrada
    }

    // Resolver vendedor (server-authoritative: valida que pertenezca a la org con rol válido)
    // Quién puede quedar ACREDITADO como operador de la venta. Con el permiso
    // prendido el técnico también: si no está en la lista, resolveOperador lo
    // descarta en silencio y cae al fallback, y la venta que hizo el técnico
    // termina atribuida a otro.
    const vendedorId = await resolveOperador(
      organizationId!,
      data.vendedorId,
      userId!,
      { roles: tecnicosOperanPos ? ["VENDEDOR", "ADMIN", "TECNICO"] : ["VENDEDOR", "ADMIN"] }
    )

    // Crear venta atómicamente
    const rpcParams: Record<string, any> = {
      p_org_id: organizationId!,
      p_vendedor_id: vendedorId,
      p_cliente_id: data.clienteId || null,
      p_cliente_nombre: data.clienteNombre,
      p_cliente_telefono: data.clienteTelefono || null,
      p_subtotal: subtotal,
      p_descuento: descuentoMonto,
      p_tipo_descuento: data.tipoDescuento,
      p_porcentaje_descuento: data.porcentajeDescuento,
      p_total: total,
      p_metodo_pago: data.metodoPago,
      p_observaciones: data.observaciones || null,
      p_numero_referencia: data.numeroReferencia || null,
      p_cuotas: data.cuotas || null,
      p_recargo_porcentaje: data.recargoPorcentaje || null,
      p_monto_original: data.montoOriginal || null,
      p_items: pItems,
      p_idempotency_key: data.idempotencyKey || null,
      p_deposito_id: resolvedDepositoId,
      p_sucursal_id: sucursalId,
    }

    if (data.pagos && data.pagos.length > 0) {
      rpcParams.p_pagos = conciliacion.pagos
    } else if (!parcial && data.metodoPago === "CUENTA_CORRIENTE") {
      // Camino viejo (sin array de pagos) pagando todo con saldo a favor: el
      // SQL registraba el pago sin descontar el saldo del cliente. Como pago
      // explícito pasa por usar_cuenta_corriente, que descuenta y valida.
      rpcParams.p_pagos = [{ metodo: "CUENTA_CORRIENTE", monto: total }]
    } else if (parcial) {
      // Deferred payment ("paga después"): send empty array
      // RPC distinguishes NULL (legacy full payment) vs empty array (no payments)
      rpcParams.p_pagos = []
    }

    // Con un pedido, el RPC de conversión: corre crear_venta_atomica con los
    // mismos parámetros, pero antes suelta la reserva del pedido (si no, la
    // venta la contaría como ajena y faltaría stock) y deja venta_id en él.
    const { data: rpcResult, error: rpcError } = pedido
      ? await supabaseAdmin.rpc("convertir_cotizacion_venta_atomica", { ...rpcParams, p_cotizacion_id: pedido.id })
      : await supabaseAdmin.rpc("crear_venta_atomica", rpcParams)

    if (rpcError) {
      // 23505: violación del índice único de idempotencia → la venta ya existe.
      // Reintento idempotente: devolver la venta original sin duplicar.
      if ((rpcError as any).code === "23505" && data.idempotencyKey) {
        const existente = await ventaIdempotente(organizationId!, data.idempotencyKey, role)
        if (existente) return existente

        // 23505 de idempotencia pero la venta original aún no es visible
        // (carrera de commit). No es un error del usuario; pedir reintento.
        return NextResponse.json(
          { error: "La venta ya se está registrando (reintento en curso). Volvé a intentar en unos segundos." },
          { status: 409 }
        )
      }

      // Reintento de una venta que ya entró: el RPC valida el stock antes de
      // chocar con el índice de idempotencia, así que reintentar la venta de la
      // última unidad respondía "Stock insuficiente" por una venta ya cobrada.
      // Ante cualquier rechazo, si la clave ya tiene venta se devuelve esa.
      if (data.idempotencyKey) {
        const existente = await ventaIdempotente(organizationId!, data.idempotencyKey, role)
        if (existente) return existente
      }

      if (rpcError.code === "P0020") {
        return NextResponse.json({ error: "Este pedido ya se cobró en otra venta" }, { status: 409 })
      }

      // Mapped deposit error codes
      if (rpcError.code === "P0010") {
        // El nombre solo se necesita acá: resolverlo de forma diferida evita
        // una query extra en cada venta exitosa.
        //
        // Solo se nombra la sucursal cuando la venta salió de SU depósito. Sin
        // depositoId resuelto el RPC corrió con p_deposito_id = null y drenó de
        // toda la organización: el faltante es org-wide y esa sucursal no tiene
        // depósito principal, así que nombrarla sería falso (mismo criterio que
        // el indicador "Vendiendo desde", ver derivarLecturaVenta).
        const sucursalNombre =
          sucursalId && resolvedDepositoId
            ? await getNombreSucursal(organizationId!, sucursalId)
            : null
        return NextResponse.json(
          {
            error: sucursalNombre
              ? `Stock insuficiente en el depósito de ${sucursalNombre}`
              : "Stock insuficiente en el depósito seleccionado",
          },
          { status: 400 }
        )
      }
      if (rpcError.code === "P0011") {
        return NextResponse.json(
          { error: "La organización no tiene depósito principal configurado" },
          { status: 400 }
        )
      }

      // Los errores de RAISE EXCEPTION vienen en error.message
      console.error("Error en crear_venta_atomica:", rpcError)
      return NextResponse.json(
        { error: rpcError.message || "Error al crear venta" },
        { status: 400 }
      )
    }

    const ventaId = rpcResult?.ventaId || rpcResult

    let advertencia: string | undefined

    // Un pedido cobrado sin confirmar antes queda ACEPTADO (el RPC ya le puso
    // venta_id). Si falla, la venta está hecha y el pedido figura cobrado igual.
    if (pedido && pedido.estado === "ENVIADA") {
      const { error: aceptarError } = await supabaseAdmin
        .from("cotizaciones")
        .update({ estado: "ACEPTADA", fecha_aprobacion: new Date().toISOString() })
        .eq("id", pedido.id)
        .eq("organization_id", organizationId!)
        .eq("estado", "ENVIADA")
      if (aceptarError) console.error("No se pudo marcar aceptado el pedido cobrado:", aceptarError)
    }

    // Snapshot fiscal en la venta (solo si el régimen está activo o hubo
    // redondeo). Las columnas existen porque fiscalActivo ⇒ la org configuró
    // IVA/redondeo ⇒ migración 229 aplicada (sin hazard de orden de deploy).
    if (ventaId && fiscalActivo) {
      const { error: ivaError } = await supabaseAdmin
        .from("ventas")
        .update({
          iva_neto: ivaNeto,
          iva_monto: ivaMonto,
          iva_tasa: ivaTasa,
          iva_regimen: ivaRegimen,
          redondeo_monto: redondeoMonto,
        })
        .eq("id", ventaId)
      if (ivaError) {
        // La venta ya está creada (stock descontado, pagos y deuda
        // registrados): responder 500 hacía creer que falló y el cajero la
        // volvía a cargar. Se avisa y se sigue.
        console.error("Error al guardar snapshot IVA:", ivaError)
        advertencia = "La venta se registró, pero no se pudieron guardar los datos de IVA. Revisala en el detalle."
      }
    }

    // Registrar aprobación de descuento si aplica
    if (descuentoMonto > 0) {
      const { error: descuentoError } = await supabaseAdmin
        .from("ventas")
        .update({
          descuento_aprobado_por: userId!,
          descuento_motivo: data.descuentoMotivo || null,
        })
        .eq("id", ventaId)
      if (descuentoError) {
        console.error("Error al guardar atribución de descuento:", descuentoError)
        // Non-fatal: log but continue
      }
    }

    // Obtener venta completa con relaciones
    const { data: ventaCompleta } = await supabaseAdmin
      .from("ventas")
      .select(`
        *,
        clientes (*),
        users:vendedor_id (id, nombre),
        items_venta (*, inventario (*)),
        garantias_venta (*),
        pagos_venta (*),
        devoluciones_venta (*, items_devolucion(*))
      `)
      .eq("id", ventaId)
      .single()

    // Registrar en auditoría
    const audit = createAuditLogger(organizationId!, userId!, request)
    await audit.create("ventas", ventaId, {
      numero_venta: ventaCompleta?.numero_venta,
      total: ventaCompleta?.total,
      items: data.items.length,
    })

    // Obtener nombre de la organización para el mensaje de WhatsApp
    const { data: org } = await supabaseAdmin
      .from("organizations")
      .select("nombre, nombre_mostrar")
      .eq("id", organizationId!)
      .single()

    // Webhook outbound: venta.completada (fire-and-forget)
    despuesDeResponder(emitWebhookEvent(organizationId!, "venta.completada", {
      id: ventaId,
      numeroVenta: ventaCompleta?.numero_venta ?? null,
      clienteNombre: data.clienteNombre,
      total,
      metodoPago: data.metodoPago,
      items: data.items.length,
    }).catch(() => {}))

    // Formatear respuesta
    const response = {
      ...conTelefonoSegunPermiso(formatVenta(ventaCompleta), await puedeVerTelefonoClientes(role, organizationId!)),
      organizationName: org?.nombre_mostrar || org?.nombre || null,
      ...(advertencia ? { advertencia } : {}),
    }

    return NextResponse.json(response, { status: 201 })
  } catch (error) {
    if (error instanceof z.ZodError) {
      const firstError = error.issues[0]
      const field = firstError.path.join(".")
      const message = field ? `${field}: ${firstError.message}` : firstError.message
      console.error("Zod validation errors:", JSON.stringify(error.issues, null, 2))
      return NextResponse.json(
        { error: message },
        { status: 400 }
      )
    }
    console.error("Error creating venta:", error)
    return NextResponse.json(
      { error: "Error al crear venta" },
      { status: 500 }
    )
  }
}

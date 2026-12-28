import { NextResponse } from "next/server"
import { requireAuth, requireInventarioAccess, hasInventarioAccess, resolveVendedoresHabilitados } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import {
  depositoPermitido,
  depositoPorDefecto,
  moverStockInicialADeposito,
  DEPOSITO_INVALIDO,
} from "@/lib/depositos"
import { formatInventario } from "@/lib/db-utils"
import { selectConFallback } from "@/lib/variantes"
import { adjuntarFotoDeRespaldo } from "@/lib/variantes-fotos"
import { registrarCreacion } from "@/lib/inventario-eventos"
import { validarMonedaEscritura } from "@/lib/currency/catalogo"
import { cargarConfigMoneda } from "@/lib/currency/tipo-cambio.server"
import { validarTasaIvaProducto } from "@/lib/inventario-iva"
import { z } from "zod"

const inventarioSchema = z.object({
  codigo: z.string().min(1, "El código es requerido"),
  nombre: z.string().min(1, "El nombre es requerido"),
  descripcion: z.string().optional(),
  categoria: z.string().min(1, "La categoría es requerida"),
  tipoDispositivo: z.string().min(1, "El tipo de dispositivo es requerido"),
  stock: z.number().int().min(0),
  precioCompra: z.number().min(0),
  precioVenta: z.number().min(0),
  proveedor: z.string().optional(),
  // Nota: los ids del schema usan cuid (generate_cuid()), no uuid,
  // así que solo validamos que sea un string no vacío.
  proveedorId: z.string().min(1).nullable().optional(),
  stockMinimo: z.number().int().min(0).nullable().optional(),
  stockMaximo: z.number().int().min(0).nullable().optional(),
  puntoReorden: z.number().int().min(0).nullable().optional(),
  barcode: z.string().nullable().optional(),
  ubicacion: z.string().max(200).nullable().optional(),
  // Depósito donde cae el stock inicial (cuid). Opcional: sin él, va al principal.
  depositoId: z.string().min(1).nullable().optional(),
  diasGarantiaDefault: z.number().int().min(0).nullable().optional(),
  trackeaLotes: z.boolean().optional(),
  trackeaSeries: z.boolean().optional(),
  diasAlertaVencimiento: z.number().int().min(1).max(365).nullable().optional(),
  // Legacy: accepted and ignored so a client from before the variant groups (a cached
  // PWA bundle) still saves. It is never written; groups are the only variants now.
  tieneVariantes: z.boolean().optional(),
  esKit: z.boolean().optional(),
  tipoKit: z.enum(["ENSAMBLADO", "VIRTUAL"]).nullable().optional(),
  // Currency of the price: null = the organization's local currency. Any string passes the schema
  // on purpose: validarMonedaEscritura owns the business rule and its message.
  moneda: z.string().nullable().optional(),
  // Tasa de IVA del producto: null = la del negocio. Se valida contra las tasas del país en el handler.
  ivaTasa: z.number().nullable().optional(),
})

const KIT_SIN_TIPO = "Un kit necesita un tipo: ensamblado o virtual"

// The list reads the variant columns (migration 355) in their own select step. While
// that migration is not applied the database answers with a missing-column error and
// the list falls back to the plain select, which is the one the list always used.
const LISTA_SELECT_BASE =
  "id, codigo, nombre, descripcion, categoria, tipo_dispositivo, stock, stock_reservado, precio_compra, precio_venta, proveedor, proveedor_id, imagen_url, imagen_path, stock_minimo, stock_maximo, punto_reorden, ubicacion, barcode, trackea_lotes, trackea_series, dias_alerta_vencimiento, dias_garantia_default, tiene_variantes, es_kit, tipo_kit, moneda, iva_tasa, deleted_at, deleted_by, created_at, proveedores:proveedor_id(id, nombre)"
const LISTA_SELECT_CON_GRUPO = `${LISTA_SELECT_BASE}, grupo_id, atributos`

export async function GET(request: Request) {
  try {
    const { error, organizationId, role } = await requireAuth()
    if (error) return error

    // Purchase cost (precioCompra) follows hasInventarioAccess: ADMIN always,
    // VENDEDOR only if the org opted in (vendedores_administran_inventario),
    // TECNICO never.
    const vendedoresHabilitados = role === "VENDEDOR"
      ? await resolveVendedoresHabilitados(organizationId!)
      : false
    const canViewCost = hasInventarioAccess(role, vendedoresHabilitados)

    const { searchParams } = new URL(request.url)
    const search = searchParams.get("search") || ""
    // Repetible: una categoría escrita de varias formas ("Pantalla", "Pantallas")
    // llega como todas sus escrituras.
    const categorias = searchParams.getAll("categoria").filter(Boolean)
    const tipoDispositivo = searchParams.get("tipoDispositivo") || ""
    const proveedorId = searchParams.get("proveedorId") || ""
    const bajoStock = searchParams.get("bajoStock") === "true"
    // Solo para quien ve costos: si no, el filtro revelaría qué costos faltan.
    const costoPorRevisar = searchParams.get("costo") === "revisar" && canViewCost

    // Paginación
    const page = parseInt(searchParams.get("page") || "1")
    const limit = Math.min(parseInt(searchParams.get("limit") || "20"), 100)
    const offset = (page - 1) * limit

    // Sorting
    const sortByParam = searchParams.get("sortBy") || "nombre"
    const sortMap: Record<string, string> = {
      nombre: "nombre",
      codigo: "codigo",
      stock: "stock",
      precioVenta: "precio_venta",
      precioCompra: "precio_compra",
      categoria: "categoria",
      createdAt: "created_at",
    }
    const sortBy = sortMap[sortByParam] || "nombre"
    const sortOrder = searchParams.get("sortOrder") === "desc" ? false : true

    const includeArchived = searchParams.get("includeArchived") === "true"
    // "local" = priced in the local currency, "divisa" = priced in a foreign one; anything else = all.
    const monedaFiltro = searchParams.get("moneda")


    // Escape PostgREST .or() metacharacters: una coma sin escapar separa
    // expresiones, paréntesis abren grupos. Sin esto, búsquedas como
    // "Smith, John" o "(15)" rompen el parser y devuelven 0 filas o error.
    // Los comodines % y _ del ILIKE quedan deliberadamente intactos
    // (no son inyectables: solo afectan el patrón de match).
    const safeSearch = search.replace(/[,()\\]/g, "\\$&")

    const buildQuery = (select: string, mode: "fts" | "ilike") => {
      let q = supabaseAdmin
        .from("inventario")
        .select(select, { count: "exact" })
        .eq("organization_id", organizationId!)
        .order(sortBy, { ascending: sortOrder })
        // Desempate: con valores repetidos las páginas pueden repetir filas y saltear otras.
        .order("id")

      if (!includeArchived) {
        q = q.is("deleted_at", null)
      }

      if (search) {
        if (mode === "fts") {
          q = q.textSearch("search_vector", search, { type: "plain", config: "spanish" })
        } else {
          q = q.or(
            `nombre.ilike.%${safeSearch}%,codigo.ilike.%${safeSearch}%,barcode.ilike.%${safeSearch}%,descripcion.ilike.%${safeSearch}%`
          )
        }
      }

      if (categorias.length === 1) {
        q = q.eq("categoria", categorias[0])
      } else if (categorias.length > 1) {
        q = q.in("categoria", categorias)
      }

      // Campo calculado de la migración 440 (sin costo o costo de relleno).
      if (costoPorRevisar) {
        q = q.eq("costo_por_revisar", true)
      }

      if (tipoDispositivo) {
        q = q.eq("tipo_dispositivo", tipoDispositivo)
      }

      if (proveedorId) {
        if (proveedorId === "none") {
          q = q.is("proveedor_id", null)
        } else {
          q = q.eq("proveedor_id", proveedorId)
        }
      }

      if (monedaFiltro === "local") {
        q = q.is("moneda", null)
      } else if (monedaFiltro === "divisa") {
        q = q.not("moneda", "is", null)
      }

      // Campo calculado de la migración 441: compara contra el mínimo del ítem
      // y, si no tiene, contra el umbral general (igual que la card).
      if (bajoStock) {
        q = q.eq("bajo_stock", true)
      }

      return q.range(offset, offset + limit - 1)
    }

    // El full-text index (search_vector) matchea palabras COMPLETAS ya
    // stemmeadas: escribir "panta" no encuentra "Pantalla". Para que la
    // busqueda incremental (type-ahead) sirva, si FTS no devuelve nada
    // reintentamos con ILIKE, que si matchea substrings. El costo extra
    // solo se paga cuando FTS ya fallo.
    //
    // `listar` remembers a downgrade of the select: the ILIKE retry never goes
    // back to the variant columns that just failed.
    const listar = selectConFallback(
      (select, mode: "fts" | "ilike") => buildQuery(select, mode),
      [LISTA_SELECT_CON_GRUPO, LISTA_SELECT_BASE]
    )
    const useFts = search.trim().length >= 3
    let { data: inventario, error: dbError, count } = await listar(useFts ? "fts" : "ilike")

    if (dbError) {
      throw dbError
    }

    if (useFts && !count) {
      const fallback = await listar("ilike")
      if (fallback.error) {
        throw fallback.error
      }
      inventario = fallback.data
      count = fallback.count
    }

    // Display-only fallback photo for variants without their own (costs nothing unless a
    // grouped row on this page lacks a photo; best-effort).
    const data = await adjuntarFotoDeRespaldo(
      organizationId!,
      (inventario ?? []).map((item) => formatInventario(item, canViewCost)!)
    )

    return NextResponse.json({
      data,
      total: count || 0,
      page,
      limit,
      totalPages: Math.ceil((count || 0) / limit),
    }, {
      headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
    })
  } catch (error) {
    console.error("Error fetching inventario:", error)
    return NextResponse.json(
      { error: "Error al obtener inventario" },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requireInventarioAccess()
    if (error) return error

    const body = await request.json()
    const data = inventarioSchema.parse(body)

    // DB check (migración 177): un kit necesita tipo. Validar acá evita un 500.
    if (data.esKit === true && !data.tipoKit) {
      return NextResponse.json({ error: KIT_SIN_TIPO }, { status: 400 })
    }

    // Límite de seguridad: nunca confiar en un depósito que mandó el cliente.
    // depositoPermitido aplica la regla única: de ESTA org, activo, no borrado y,
    // si no es ADMIN, de su propia sucursal (el ADMIN no depende de la cookie).
    if (data.depositoId) {
      const permitido = await depositoPermitido({
        depositoId: data.depositoId,
        organizationId: organizationId!,
        role,
        userSucursalId: session!.user.sucursalId ?? null,
      })
      if (!permitido) {
        return NextResponse.json({ error: DEPOSITO_INVALIDO }, { status: 400 })
      }
    }

    // The foreign-currency rules need the organization's config: read it only when a currency is
    // asked for, so a plain (local) create costs no extra query.
    let moneda: "USD" | "EUR" | null = null
    if (data.moneda != null) {
      const { config } = await cargarConfigMoneda(organizationId!)
      const validacion = validarMonedaEscritura(data.moneda, undefined, config)
      if (!validacion.ok) return NextResponse.json({ error: validacion.error }, { status: 400 })
      moneda = validacion.moneda
    }

    const errorIva = await validarTasaIvaProducto(organizationId!, data.ivaTasa)
    if (errorIva) return NextResponse.json({ error: errorIva }, { status: 400 })

    let codigo = data.codigo
    let inventario = null
    let retries = 3

    // Coerce diasGarantiaDefault: empty/null/invalid → null
    const diasGarantiaDefaultVal =
      data.diasGarantiaDefault != null && Number.isFinite(data.diasGarantiaDefault) && data.diasGarantiaDefault >= 0
        ? data.diasGarantiaDefault
        : null

    while (retries > 0) {
      const insertPayload: Record<string, any> = {
        codigo,
        nombre: data.nombre,
        descripcion: data.descripcion || null,
        categoria: data.categoria,
        tipo_dispositivo: data.tipoDispositivo,
        stock: data.stock,
        precio_compra: data.precioCompra,
        precio_venta: data.precioVenta,
        proveedor: data.proveedor || null,
        proveedor_id: data.proveedorId ?? null,
        stock_minimo: data.stockMinimo ?? null,
        stock_maximo: data.stockMaximo ?? null,
        punto_reorden: data.puntoReorden ?? null,
        barcode: data.barcode?.trim() || null,
        ubicacion: data.ubicacion?.trim() || null,
        dias_garantia_default: diasGarantiaDefaultVal,
        moneda,
        organization_id: organizationId!,
      }

      // Per-item flags: only written when sent, so the DB defaults apply otherwise.
      if (data.trackeaLotes !== undefined) insertPayload.trackea_lotes = data.trackeaLotes
      if (data.trackeaSeries !== undefined) insertPayload.trackea_series = data.trackeaSeries
      if (data.diasAlertaVencimiento !== undefined) insertPayload.dias_alerta_vencimiento = data.diasAlertaVencimiento
      if (data.esKit !== undefined) insertPayload.es_kit = data.esKit
      if (data.tipoKit !== undefined) insertPayload.tipo_kit = data.tipoKit
      if (data.ivaTasa !== undefined) insertPayload.iva_tasa = data.ivaTasa

      let { data: result, error: dbError } = await supabaseAdmin
        .from("inventario")
        .insert(insertPayload)
        .select("*, proveedores:proveedor_id(id, nombre)")
        .single()

      // Deploy-safe: if migration 231 hasn't run yet, column doesn't exist — retry without it
      if (dbError && (dbError as any).code === "PGRST204") {
        delete insertPayload.dias_garantia_default
        const retry = await supabaseAdmin
          .from("inventario")
          .insert(insertPayload)
          .select("*, proveedores:proveedor_id(id, nombre)")
          .single()
        result = retry.data
        dbError = retry.error as any
      }

      if (!dbError) {
        inventario = result
        break
      }

      if (dbError.code === "23505") {
        // Código duplicado: generar siguiente código automáticamente
        retries--
        if (retries === 0) {
          return NextResponse.json(
            { error: "No se pudo generar un código único. Intentá de nuevo." },
            { status: 400 }
          )
        }
        // Non-greedy capture: prefix toma lo mínimo posible, dígitos toman
        // el run final completo. Crítico para que "ABC-099" → "ABC-100"
        // (con greedy, prefix se comía un "9" y daba "ABC-0910").
        const match = codigo.match(/^(.+?)(\d+)$/)
        if (match) {
          const prefix = match[1]
          const num = parseInt(match[2], 10) + 1
          // Pad al ancho del bloque original; si num excede ese ancho,
          // toString() ya devuelve la longitud necesaria y padStart no recorta.
          codigo = `${prefix}${num.toString().padStart(match[2].length, "0")}`
        } else {
          return NextResponse.json(
            { error: "Ya existe un item con ese código" },
            { status: 400 }
          )
        }
        continue
      }

      throw dbError
    }

    // Stock inicial en el depósito elegido, o en el de la sucursal de quien crea
    // cuando no eligió (ADMIN viendo "todas": null, se queda donde lo siembra el
    // trigger de la migración 291, el principal de la org). Ver
    // moverStockInicialADeposito. Si falla, el item ya existe: un 500 haría
    // reintentar y duplicar. Se responde 201 con advertencia; el stock queda en
    // el principal (consistente).
    let advertencia: string | undefined
    if (inventario && data.stock > 0) {
      try {
        const destinoId =
          data.depositoId ??
          (await depositoPorDefecto({
            organizationId: organizationId!,
            role,
            userSucursalId: session!.user.sucursalId ?? null,
          }))
        if (destinoId) {
          await moverStockInicialADeposito({
            inventarioId: inventario.id,
            depositoId: destinoId,
            stock: data.stock,
            organizationId: organizationId!,
          })
        }
      } catch (moveError) {
        console.error("Error moviendo stock inicial al depósito elegido:", moveError)
        advertencia = "El stock quedó en el depósito principal"
      }
    }

    // Audit log + webhook outbound: inventario.created (fire-and-forget)
    if (inventario) registrarCreacion({ organizationId: organizationId!, userId, request }, inventario)

    // POST corre detrás de requireInventarioAccess(): el permiso de costo ya
    // está resuelto por el guard.
    return NextResponse.json(
      advertencia
        ? { ...formatInventario(inventario, true), advertencia }
        : formatInventario(inventario, true),
      { status: 201 }
    )
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error creating inventario:", error)
    return NextResponse.json(
      { error: "Error al crear item de inventario" },
      { status: 500 }
    )
  }
}

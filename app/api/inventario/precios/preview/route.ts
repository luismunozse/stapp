import { NextResponse } from "next/server"
import { z } from "zod"
import { requireInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { tasasIvaOrganizacion } from "@/lib/inventario-iva"
import { loadWorkbook, mapRows, planStock, readSheetRows } from "@/lib/precios-import"

const mappingSchema = z.object({
  codigo: z.number().int().min(0),
  nombre: z.number().int().min(0).optional(),
  precioCompra: z.number().int().min(0).optional(),
  precioVenta: z.number().int().min(0).optional(),
  stock: z.number().int().min(0).optional(),
  ivaTasa: z.number().int().min(0).optional(),
})

const schema = z.object({
  file: z.string().min(1),
  sheet: z.string().min(1),
  headerRow: z.number().int().min(0),
  mapping: mappingSchema,
  options: z
    .object({
      onlyIncreasePrices: z.boolean().optional(),
      stockModo: z.enum(["sumar", "reemplazar"]).optional(),
    })
    .optional(),
})

export async function POST(request: Request) {
  try {
    const { error, organizationId } = await requireInventarioAccess()
    if (error) return error

    const body = await request.json()
    const { file, sheet, headerRow, mapping, options } = schema.parse(body)

    if (mapping.precioCompra == null && mapping.precioVenta == null && mapping.stock == null && mapping.ivaTasa == null) {
      return NextResponse.json(
        { error: "Mapeá al menos una columna de precio (compra o venta), de stock o de IVA" },
        { status: 400 }
      )
    }
    const stockModo = options?.stockModo
    if (mapping.stock != null && !stockModo) {
      return NextResponse.json(
        { error: "Elegí si el stock del Excel se suma o reemplaza al actual" },
        { status: 400 }
      )
    }

    const workbook = await loadWorkbook(file)
    const ws = workbook.getWorksheet(sheet)
    if (!ws) {
      return NextResponse.json({ error: `Hoja "${sheet}" no encontrada` }, { status: 400 })
    }

    const rows = readSheetRows(ws)
    // Las tasas admitidas las da el país de la organización, nunca el navegador.
    const ivaOpciones = mapping.ivaTasa != null ? await tasasIvaOrganizacion(organizationId!) : []
    const mapped = mapRows(rows, headerRow, mapping, ivaOpciones)

    const codigos = Array.from(
      new Set(mapped.filter((m) => m.codigo).map((m) => m.codigo))
    )

    type InventarioRow = {
      id: string
      codigo: string
      nombre: string
      precio_compra: string | number
      precio_venta: string | number
      moneda: string | null
      stock: number | null
      trackea_series: boolean | null
      trackea_lotes: boolean | null
      es_kit: boolean | null
      tipo_kit: string | null
      iva_tasa: string | number | null
    }
    const found: Record<string, InventarioRow> = {}
    if (codigos.length > 0) {
      // De a tramos: una lista larga en `.in()` no entra en la URL.
      const CHUNK = 200
      for (let i = 0; i < codigos.length; i += CHUNK) {
        const slice = codigos.slice(i, i + CHUNK)
        const { data, error: dbError } = await supabaseAdmin
          .from("inventario")
          .select(
            "id, codigo, nombre, precio_compra, precio_venta, moneda, stock, trackea_series, trackea_lotes, es_kit, tipo_kit, iva_tasa"
          )
          .eq("organization_id", organizationId!)
          .is("deleted_at", null)
          .in("codigo", slice)
        if (dbError) throw dbError
        for (const row of (data ?? []) as InventarioRow[]) {
          found[row.codigo] = row
        }
      }
    }

    const updates: Array<{
      id: string
      codigo: string
      nombre: string
      precioCompraActual: number | null
      precioVentaActual: number | null
      precioCompraNuevo: number | null
      precioVentaNuevo: number | null
      /** Currency the item's prices are in: null = local. */
      moneda: string | null
      /** Value read from the spreadsheet's stock column (null = empty or not mapped). */
      stockExcel: number | null
      stockActual: number
      /** Stock after applying; null = this row leaves the stock alone. */
      stockNuevo: number | null
      /** Why the stock of this product is not changed. */
      stockBloqueo: string | null
      /** Tasa de IVA del producto hoy (null = la del negocio) y la que trae el Excel (null = no cambia). */
      ivaActual: number | null
      ivaNuevo: number | null
      cambia: boolean
    }> = []
    const unmatched: Array<{ rowIndex: number; codigo: string; nombre: string }> = []
    const errors: Array<{ rowIndex: number; codigo: string; message: string }> = []

    for (const m of mapped) {
      if (m.errors.length > 0) {
        errors.push({ rowIndex: m.rowIndex, codigo: m.codigo, message: m.errors.join("; ") })
        continue
      }
      const inv = found[m.codigo]
      if (!inv) {
        unmatched.push({ rowIndex: m.rowIndex, codigo: m.codigo, nombre: m.nombre })
        continue
      }
      const actualCompra = inv.precio_compra != null ? Number(inv.precio_compra) : null
      const actualVenta = inv.precio_venta != null ? Number(inv.precio_venta) : null
      let nuevoCompra = m.precioCompra
      let nuevoVenta = m.precioVenta
      if (options?.onlyIncreasePrices) {
        if (nuevoCompra != null && actualCompra != null && nuevoCompra < actualCompra) nuevoCompra = null
        if (nuevoVenta != null && actualVenta != null && nuevoVenta < actualVenta) nuevoVenta = null
      }
      const cambiaCompra = nuevoCompra != null && nuevoCompra !== actualCompra
      const cambiaVenta = nuevoVenta != null && nuevoVenta !== actualVenta
      const stock = planStock(inv, stockModo ? m.stock : null, stockModo ?? "reemplazar")
      const cambiaStock = stock.stockNuevo !== null
      const ivaActual = inv.iva_tasa != null ? Number(inv.iva_tasa) : null
      const cambiaIva = m.ivaTasa !== null && m.ivaTasa !== ivaActual
      const cambia = cambiaCompra || cambiaVenta || cambiaStock || cambiaIva
      updates.push({
        id: inv.id,
        codigo: inv.codigo,
        nombre: inv.nombre,
        precioCompraActual: actualCompra,
        precioVentaActual: actualVenta,
        precioCompraNuevo: cambiaCompra ? nuevoCompra : null,
        precioVentaNuevo: cambiaVenta ? nuevoVenta : null,
        moneda: inv.moneda ?? null,
        stockExcel: stockModo ? m.stock : null,
        stockActual: stock.stockActual,
        stockNuevo: stock.stockNuevo,
        stockBloqueo: stock.bloqueo,
        ivaActual,
        ivaNuevo: cambiaIva ? m.ivaTasa : null,
        cambia,
      })
    }

    return NextResponse.json({
      summary: {
        totalRows: mapped.length,
        matched: updates.filter((u) => u.cambia).length,
        sinCambios: updates.filter((u) => !u.cambia).length,
        unmatched: unmatched.length,
        errors: errors.length,
        stockBloqueados: updates.filter((u) => u.stockBloqueo !== null).length,
      },
      updates,
      unmatched,
      errors,
    })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: err.issues[0].message }, { status: 400 })
    }
    console.error("Error preview precios:", err)
    return NextResponse.json({ error: "Error al generar la vista previa" }, { status: 500 })
  }
}

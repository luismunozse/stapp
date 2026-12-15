import ExcelJS from "exceljs"
import { parseMonto } from "./parse-money"

export type Cell = string | number | null

export interface SheetPreview {
  name: string
  totalRows: number
  rows: Cell[][] // first N raw rows for header picker
}

function resolveCell(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return null
  if (typeof value === "number" || typeof value === "string") return value
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE"
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "object" && "result" in value) {
    return resolveCell((value as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue)
  }
  if (typeof value === "object" && "richText" in value) {
    return (value as ExcelJS.CellRichTextValue).richText.map((rt) => rt.text).join("")
  }
  if (typeof value === "object" && "text" in value) {
    return String((value as ExcelJS.CellHyperlinkValue).text ?? "")
  }
  return String(value)
}

export async function loadWorkbook(base64: string): Promise<ExcelJS.Workbook> {
  const buffer = Buffer.from(base64, "base64")
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(
    buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
  )
  return workbook
}

export function readSheetRows(
  worksheet: ExcelJS.Worksheet,
  limit: number = Number.MAX_SAFE_INTEGER
): Cell[][] {
  const rows: Cell[][] = []
  let count = 0
  worksheet.eachRow({ includeEmpty: false }, (row) => {
    if (count >= limit) return
    const values = (row.values as ExcelJS.CellValue[]).slice(1)
    rows.push(values.map(resolveCell))
    count++
  })
  return rows
}

export async function getSheetPreviews(base64: string, perSheetLimit = 30): Promise<SheetPreview[]> {
  const workbook = await loadWorkbook(base64)
  return workbook.worksheets.map((ws) => ({
    name: ws.name,
    totalRows: ws.rowCount,
    rows: readSheetRows(ws, perSheetLimit),
  }))
}

/**
 * Parse a price-like cell value into a non-negative number rounded to cents.
 * Delegates to the shared `parseMonto` (same rules as the CSV/Excel
 * import: "1.500" = 1500, "1.500,50" = 1500.5, "1,234.56" = 1234.56, "$ 1234").
 * Returns null if the value is empty, negative or unparseable.
 */
export function parsePrice(raw: Cell): number | null {
  if (raw === null || raw === undefined) return null
  const n = parseMonto(raw)
  if (n === null || n < 0) return null
  return Math.round(n * 100) / 100
}

export function normalizeCodigo(raw: Cell): string {
  if (raw === null || raw === undefined) return ""
  return String(raw).trim()
}

/**
 * Parse a stock cell into a non-negative whole number ("1.500" = 1500, "12" = 12).
 * Returns null if the value is empty, negative, fractional or unparseable: a stock
 * of "2,5" is a typo, not something to round.
 */
export function parseStock(raw: Cell): number | null {
  if (raw === null || raw === undefined) return null
  const n = parseMonto(raw)
  if (n === null || n < 0 || !Number.isInteger(n) || n > 1_000_000) return null
  return n
}

export interface ColumnMapping {
  codigo?: number
  nombre?: number
  precioCompra?: number
  precioVenta?: number
  stock?: number
}

export interface MappedRow {
  rowIndex: number // 0-based within data rows (excluding headers)
  codigo: string
  nombre: string
  precioCompra: number | null
  precioVenta: number | null
  stock: number | null
  errors: string[]
}

export function mapRows(
  rows: Cell[][],
  headerRow: number,
  mapping: ColumnMapping
): MappedRow[] {
  const dataRows = rows.slice(headerRow + 1)
  const out: MappedRow[] = []
  dataRows.forEach((row, idx) => {
    const errors: string[] = []
    const codigo = mapping.codigo != null ? normalizeCodigo(row[mapping.codigo]) : ""
    const nombre = mapping.nombre != null ? normalizeCodigo(row[mapping.nombre]) : ""
    let precioCompra: number | null = null
    let precioVenta: number | null = null
    if (mapping.precioCompra != null) {
      const v = row[mapping.precioCompra]
      if (v !== null && v !== "" && v !== undefined) {
        const p = parsePrice(v)
        if (p === null) errors.push(`precioCompra inválido: "${v}"`)
        else precioCompra = p
      }
    }
    if (mapping.precioVenta != null) {
      const v = row[mapping.precioVenta]
      if (v !== null && v !== "" && v !== undefined) {
        const p = parsePrice(v)
        if (p === null) errors.push(`precioVenta inválido: "${v}"`)
        else precioVenta = p
      }
    }

    let stock: number | null = null
    let stockInvalido = false
    if (mapping.stock != null) {
      const v = row[mapping.stock]
      if (v !== null && v !== "" && v !== undefined) {
        const n = parseStock(v)
        if (n === null) {
          errors.push(`stock inválido: "${v}" (tiene que ser un número entero, sin decimales)`)
          stockInvalido = true
        } else stock = n
      }
    }

    // skip fully empty rows silently
    const isEmpty =
      !codigo && !nombre && precioCompra === null && precioVenta === null && stock === null && !stockInvalido
    if (isEmpty) return

    if (!codigo) errors.push("código vacío")
    const mapeaPrecio = mapping.precioCompra != null || mapping.precioVenta != null
    const mapeaStock = mapping.stock != null
    if (precioCompra === null && precioVenta === null && stock === null && !stockInvalido) {
      errors.push(mapeaPrecio && mapeaStock ? "sin precio ni stock" : mapeaStock ? "sin stock" : "sin precio")
    }

    out.push({ rowIndex: idx, codigo, nombre, precioCompra, precioVenta, stock, errors })
  })
  return out
}

/**
 * What the stock number in the spreadsheet means.
 * - "sumar": units coming in (a delivery). Added to the current stock.
 * - "reemplazar": the stock counted. Becomes the product's stock.
 */
export type StockModo = "sumar" | "reemplazar"

export interface ItemStockFlags {
  stock: number | null
  trackea_series?: boolean | null
  trackea_lotes?: boolean | null
  es_kit?: boolean | null
  tipo_kit?: string | null
}

export interface StockPlan {
  stockActual: number
  /** Stock after the import; null when the row does not change the stock. */
  stockNuevo: number | null
  /** Why the stock of this product cannot be set from a spreadsheet. */
  bloqueo: string | null
}

/**
 * Decides what the import does to one product's stock.
 *
 * Products whose stock is made of something else are left alone: with serial
 * numbers the stock is the count of available units, with lots it is the sum of
 * the lots, and a virtual kit has no stock of its own (it comes from its parts).
 * Moving the number by hand would leave it out of step with those records.
 */
export function planStock(item: ItemStockFlags, valor: number | null, modo: StockModo): StockPlan {
  const stockActual = Number(item.stock ?? 0)
  if (valor === null) return { stockActual, stockNuevo: null, bloqueo: null }
  let bloqueo: string | null = null
  if (item.trackea_series) bloqueo = "Usa números de serie: el stock se carga con las series"
  else if (item.trackea_lotes) bloqueo = "Usa lotes: el stock se carga con los lotes"
  else if (item.es_kit && item.tipo_kit === "VIRTUAL") bloqueo = "Kit virtual: su stock sale de los componentes"
  if (bloqueo) return { stockActual, stockNuevo: null, bloqueo }
  const stockNuevo = modo === "sumar" ? stockActual + valor : valor
  return { stockActual, stockNuevo: stockNuevo === stockActual ? null : stockNuevo, bloqueo: null }
}

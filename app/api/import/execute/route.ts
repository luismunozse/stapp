import { NextResponse } from "next/server"
import { requireAuth, denyIfNoInventarioAccess } from "@/lib/auth-utils"
import { supabaseAdmin } from "@/lib/supabase"
import { depositoPorDefecto, moverStockInicialLote } from "@/lib/depositos"
import { parseCSV, parseExcel } from "@/lib/csv-parser"
import { validateCSVHeaders, normalizeHeaders, normalizeRow, generateCodigo, type TipoImportable } from "@/lib/csv-validator"
import { validateImportRows, compactRow } from "@/lib/import-rows"
import { uploadImportFile, base64ToBuffer } from "@/lib/storage"
import { enforcePlanLimit } from "@/lib/plan-limits"
import { excedeTechoDeImportacion, MAX_IMPORT_FILE_LABEL } from "@/lib/import-limits"
import { hasPlanFeature } from "@/lib/subscriptions"
import { buildInventarioPayload } from "@/lib/import-inventario-payload"
import { fetchAllRowsIn } from "@/lib/fetch-all-rows"
import { traerTodas } from "@/lib/supabase-paginar"
import { planImportServicios } from "@/lib/import-servicios"
import { siguientesCodigos } from "@/lib/servicios/codigo-y-duracion"
import { z } from "zod"

const executeSchema = z.object({
  file: z.string().min(1, "Archivo requerido"),
  mime: z.string().min(1, "Tipo de archivo requerido"),
  filename: z.string().min(1, "Nombre de archivo requerido"),
  entityType: z.enum(["CLIENTES", "INVENTARIO", "SERVICIOS"]),
})

// Vercel default 30s. Import batch puede tomar más con archivos grandes.
// Hobby plan max = 60s, Pro = 300s.
export const maxDuration = 60

const BATCH_SIZE = 500

async function batchInsert(
  client: typeof supabaseAdmin,
  table: 'clientes' | 'inventario' | 'servicios',
  items: Array<{ rowNumber: number; row: any; payload: any; sinPrecio?: boolean }>,
  results: { success: any[]; skipped: any[]; errors: any[]; sinPrecio: number; advertencia?: string }
): Promise<Array<{ id: string; stock: number }>> {
  // Para inventario se pide de vuelta id + stock de lo insertado: hace falta para
  // mover el stock inicial al deposito de la sucursal (ver mas abajo).
  const insertar = async (payload: any): Promise<{ data: any; error: any }> =>
    table === 'inventario'
      ? await client.from(table).insert(payload).select('id, stock')
      : await client.from(table).insert(payload)
  const insertados: Array<{ id: string; stock: number }> = []

  for (let start = 0; start < items.length; start += BATCH_SIZE) {
    const chunk = items.slice(start, start + BATCH_SIZE)
    const payloads = chunk.map(c => c.payload)
    const { data: filas, error } = await insertar(payloads)
    if (!error) {
      insertados.push(...(filas ?? []))
      for (const c of chunk) {
        results.success.push({ row: c.rowNumber, data: c.row })
        if (c.sinPrecio) results.sinPrecio++
      }
      continue
    }
    // Insert fallido: reintentar item por item para aislar la fila mala.
    for (const c of chunk) {
      const { data: filas, error: rowErr } = await insertar(c.payload)
      if (rowErr) {
        results.errors.push({ row: c.rowNumber, error: rowErr.message, data: c.row })
      } else {
        insertados.push(...(filas ?? []))
        results.success.push({ row: c.rowNumber, data: c.row })
        if (c.sinPrecio) results.sinPrecio++
      }
    }
  }
  return insertados
}

export async function POST(request: Request) {
  try {
    const { error, organizationId, userId, role, session } = await requireAuth()
    if (error) return error

    // Antes de `request.json()`, que es lo que materializa el base64 entero en
    // memoria. Ver lib/import-limits.ts.
    if (excedeTechoDeImportacion(request)) {
      return NextResponse.json(
        { error: `Archivo demasiado grande (máx ${MAX_IMPORT_FILE_LABEL})` },
        { status: 413 },
      )
    }

    const body = await request.json()
    const data = executeSchema.parse(body)

    // Importar inventario ES escribir inventario, así que pasa por el mismo
    // permiso que el resto de /api/inventario.
    //
    // Va lo más arriba que el handler permite, que NO es arriba de todo: el
    // discriminador (`entityType`) viaja en el body, así que hay que leerlo
    // primero. Lo que sí queda por debajo es el chequeo de plan, y ese orden
    // importa — al revés, a un vendedor que jamás va a poder importar
    // inventario se le contestaba "necesitás el plan Profesional", y un admin
    // persiguiendo ese mensaje puede pagar un upgrade que no cambia nada.
    if (data.entityType === 'INVENTARIO') {
      const denied = await denyIfNoInventarioAccess(role, organizationId!)
      if (denied) return denied
    }
    // El catálogo de servicios solo lo edita un ADMIN (mismo permiso que POST /api/servicios).
    if (data.entityType === 'SERVICIOS' && role !== 'ADMIN') {
      return NextResponse.json(
        { error: "Solo un administrador puede importar servicios" },
        { status: 403 }
      )
    }

    const hasImport = await hasPlanFeature(organizationId!, "import_export")
    if (!hasImport) {
      return NextResponse.json(
        { error: "Importación requiere el plan Profesional", code: "PREMIUM_REQUIRED" },
        { status: 403 }
      )
    }

    // Detect by filename + mime. Excel 97-2003 (.xls) no soportado por ExcelJS.
    const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    const lowerName = data.filename.toLowerCase()
    const isCsv = lowerName.endsWith('.csv') || data.mime === 'text/csv' || data.mime.includes('csv')
    const isXlsx = lowerName.endsWith('.xlsx') || data.mime === XLSX_MIME || data.mime.includes('spreadsheet')
    const isLegacyXls = (lowerName.endsWith('.xls') && !lowerName.endsWith('.xlsx')) ||
      (data.mime === 'application/vnd.ms-excel' && !isCsv && !isXlsx)

    if (isLegacyXls) {
      return NextResponse.json(
        { error: "Formato .xls (Excel 97-2003) no soportado. Guardá el archivo como .xlsx o exportá a CSV." },
        { status: 400 }
      )
    }

    let parseResult
    if (isCsv) {
      parseResult = await parseCSV(data.file)
    } else if (isXlsx) {
      parseResult = await parseExcel(data.file)
    } else {
      return NextResponse.json(
        { error: "Formato de archivo no soportado" },
        { status: 400 }
      )
    }

    if (parseResult.errors.length > 0 || parseResult.data.length === 0) {
      return NextResponse.json(
        { error: parseResult.errors[0] ?? "Archivo inválido o vacío" },
        { status: 400 }
      )
    }

    // Normalizar headers + rows (acepta aliases comunes).
    const originalHeaders = Object.keys(parseResult.data[0])
    const { canonicalHeaders, mapping } = normalizeHeaders(originalHeaders, data.entityType)
    const headerValidation = validateCSVHeaders(canonicalHeaders, data.entityType)
    if (!headerValidation.valid) {
      return NextResponse.json(
        { error: headerValidation.error },
        { status: 400 }
      )
    }
    parseResult.data = parseResult.data.map(r => normalizeRow(r, mapping))

    // Upload file to storage. Si falla (bucket sin crear / policies / cuota),
    // seguimos con import; histórico queda sin file_path.
    const buffer = base64ToBuffer(data.file)
    let filePath: string | null = null
    try {
      const upload = await uploadImportFile(organizationId!, buffer, data.mime, data.filename)
      filePath = upload.path
    } catch (uploadErr) {
      console.warn("Import upload skipped:", uploadErr instanceof Error ? uploadErr.message : uploadErr)
    }

    // Validar todas las filas primero (sync, sin I/O).
    const results = {
      success: [] as any[],
      skipped: [] as any[],
      errors: [] as any[],
      sinPrecio: 0,
      advertencia: undefined as string | undefined,
    }
    const validRows: Array<{ rowNumber: number; row: any; data: any; sinPrecio?: boolean }> = []

    // Same validation and numbering as /preview: rowNumber is the spreadsheet line.
    const checked = validateImportRows(parseResult.data, parseResult, data.entityType)
    for (const { rowNumber, row, validation } of checked) {
      if (!validation.valid) {
        results.errors.push({
          row: rowNumber,
          error: validation.message ?? validation.error!,
          ...(validation.column ? { column: validation.column } : {}),
          data: compactRow(row),
        })
        continue
      }
      validRows.push({ rowNumber, row, data: validation.data, sinPrecio: validation.sinPrecio })
    }

    if (data.entityType === 'CLIENTES') {
      // Batch dedup por telefono
      const telefonos = Array.from(new Set(validRows.map(v => v.data.telefono)))
      // De a tramos, paginado y cortando ante error: un `.in()` con todos los
      // teléfonos no entra en la URL y, si la lectura fallaba, "no existe
      // ninguno" terminaba duplicando los clientes.
      const existing = await fetchAllRowsIn<{ telefono: string }>(
        'clientes',
        'telefono',
        'telefono',
        telefonos,
        (q) => q.eq('organization_id', organizationId!)
      )
      const existingSet = new Set(existing.map(e => e.telefono))

      // Dedup entre filas del mismo archivo (primer ocurrencia gana)
      const seenInBatch = new Set<string>()
      const toInsert: Array<{ rowNumber: number; row: any; payload: any }> = []
      for (const v of validRows) {
        if (existingSet.has(v.data.telefono)) {
          results.skipped.push({ row: v.rowNumber, reason: 'Ya existe un cliente con ese teléfono', data: v.row })
          continue
        }
        if (seenInBatch.has(v.data.telefono)) {
          results.skipped.push({ row: v.rowNumber, reason: 'Teléfono duplicado dentro del archivo', data: v.row })
          continue
        }
        seenInBatch.add(v.data.telefono)
        toInsert.push({
          rowNumber: v.rowNumber,
          row: v.row,
          payload: {
            nombre: v.data.nombre,
            telefono: v.data.telefono,
            email: v.data.email || null,
            direccion: v.data.direccion || null,
            dni: v.data.dni || null,
            organization_id: organizationId!,
          },
        })
      }

      // Plan limit: chequeo una sola vez antes del batch insert.
      const limitError = toInsert.length > 0
        ? await enforcePlanLimit(organizationId!, 'clientes')
        : null
      if (limitError) {
        for (const item of toInsert) {
          results.errors.push({ row: item.rowNumber, error: 'Límite de clientes alcanzado en tu plan', data: item.row })
        }
      } else {
        await batchInsert(supabaseAdmin, 'clientes', toInsert, results)
      }
    } else if (data.entityType === 'SERVICIOS') {
      // Todos los servicios vigentes de la org: los códigos para no repetirlos y
      // los nombres para no duplicar un servicio que se cargó sin código.
      // Paginado: una lectura a secas se corta en 1.000 y duplicaba el resto.
      const { data: existentes, error: existentesError } = await traerTodas<{ codigo: string; nombre: string }>(() =>
        supabaseAdmin
          .from('servicios')
          .select('codigo, nombre')
          .eq('organization_id', organizationId!)
          .is('deleted_at', null)
          .order('id')
      )
      if (existentesError) throw existentesError

      const plan = planImportServicios(
        validRows,
        existentes,
        siguientesCodigos,
      )
      results.skipped.push(...plan.skipped)
      const toInsert = plan.toInsert.map((item) => ({
        rowNumber: item.rowNumber,
        row: item.row,
        sinPrecio: item.sinPrecio,
        payload: {
          codigo: item.codigo,
          nombre: item.data.nombre,
          descripcion: item.data.descripcion || null,
          categoria: item.data.categoria || null,
          precio: item.data.precio,
          duracion_estimada_min: item.data.duracionMin ? item.data.duracionMin : null,
          activo: true,
          moneda: null,
          organization_id: organizationId!,
        },
      }))
      await batchInsert(supabaseAdmin, 'servicios', toInsert, results)
    } else {
      // INVENTARIO: separar items con código vs autogen
      const withCodigo: typeof validRows = []
      const autoGen: typeof validRows = []
      for (const v of validRows) {
        const codigo = (v.data.codigo || '').trim()
        if (codigo) withCodigo.push({ ...v, data: { ...v.data, codigo } })
        else autoGen.push(v)
      }

      // Batch dedup contra DB por codigo
      const codigos = Array.from(new Set(withCodigo.map(v => v.data.codigo)))
      const existingSet = new Set<string>()
      if (codigos.length > 0) {
        // Mismo criterio que clientes: tramos, páginas y sin tragarse el error.
        const existing = await fetchAllRowsIn<{ codigo: string }>(
          'inventario',
          'codigo',
          'codigo',
          codigos,
          (q) => q.eq('organization_id', organizationId!)
        )
        for (const e of existing) existingSet.add(e.codigo)
      }

      // Los inactivos no se ofrecen en el inventario: tampoco se importa a ellos.
      const { data: tiposData, error: tiposError } = await supabaseAdmin
        .from('tipos_dispositivo')
        .select('codigo, nombre')
        .eq('organization_id', organizationId!)
        .eq('activo', true)
      if (tiposError) console.error('Import: no se pudieron leer los tipos del negocio:', tiposError)
      const tipos: TipoImportable[] = tiposData ?? []

      const seenInBatch = new Set<string>()
      const toInsert: Array<{ rowNumber: number; row: any; payload: any; sinPrecio?: boolean }> = []

      for (const v of withCodigo) {
        if (existingSet.has(v.data.codigo)) {
          results.skipped.push({ row: v.rowNumber, reason: 'Ya existe un item con ese código', data: v.row })
          continue
        }
        if (seenInBatch.has(v.data.codigo)) {
          results.skipped.push({ row: v.rowNumber, reason: 'Código duplicado dentro del archivo', data: v.row })
          continue
        }
        seenInBatch.add(v.data.codigo)
        toInsert.push({
          rowNumber: v.rowNumber,
          row: v.row,
          payload: buildInventarioPayload(v.data, v.data.codigo, organizationId!, tipos),
          sinPrecio: v.sinPrecio,
        })
      }

      for (const v of autoGen) {
        let codigo = generateCodigo(v.data.nombre)
        while (seenInBatch.has(codigo)) codigo = generateCodigo(v.data.nombre)
        seenInBatch.add(codigo)
        toInsert.push({
          rowNumber: v.rowNumber,
          row: v.row,
          payload: buildInventarioPayload(v.data, codigo, organizationId!, tipos),
          sinPrecio: v.sinPrecio,
        })
      }

      const insertados = await batchInsert(supabaseAdmin, 'inventario', toInsert, results)

      // El trigger de la migracion 291 siembra el stock en el principal de la org.
      // Si quien importa opera una sucursal, ese stock va a SU deposito. Los items
      // ya existen: si falla no se tira el import (reintentar duplicaria), se avisa.
      const conStock = insertados.filter(i => i.stock > 0).map(i => i.id)
      if (conStock.length > 0) {
        try {
          const depositoDestino = await depositoPorDefecto({
            organizationId: organizationId!,
            role,
            userSucursalId: session!.user.sucursalId ?? null,
          })
          if (depositoDestino) {
            await moverStockInicialLote({
              inventarioIds: conStock,
              depositoId: depositoDestino,
              organizationId: organizationId!,
            })
          }
        } catch (moveError) {
          console.error("Error moviendo stock inicial importado al depósito de la sucursal:", moveError)
          results.advertencia = "El stock quedó en el depósito principal"
        }
      }
    }

    // Save import history
    const { data: importacion, error: historyError } = await supabaseAdmin
      .from('importaciones')
      .insert({
        organization_id: organizationId!,
        user_id: userId!,
        entity_type: data.entityType,
        filename: data.filename,
        file_path: filePath ?? '',
        file_size: buffer.length,
        total_rows: parseResult.totalRows,
        success_count: results.success.length,
        skipped_count: results.skipped.length,
        error_count: results.errors.length,
        errors_detail: [...results.errors, ...results.skipped],
      })
      .select()
      .single()

    if (historyError) {
      console.error("Error saving import history:", historyError)
    }

    return NextResponse.json({
      success: true,
      importId: importacion?.id,
      results: {
        total: parseResult.totalRows,
        success: results.success.length,
        skipped: results.skipped.length,
        errors: results.errors.length,
        sinPrecio: results.sinPrecio,
        ...(results.advertencia ? { advertencia: results.advertencia } : {}),
        errorDetails: results.errors,
        skippedDetails: results.skipped,
      },
    })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.issues[0].message },
        { status: 400 }
      )
    }
    console.error("Error executing import:", error)
    return NextResponse.json(
      { error: "Error al ejecutar importación" },
      { status: 500 }
    )
  }
}

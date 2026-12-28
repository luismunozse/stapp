"use client"

import { useState, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Card, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Upload, Download, AlertCircle, CheckCircle2, FileSpreadsheet } from "lucide-react"
import { Progress } from "@/components/ui/progress"
import type { EntityImportType } from "@/types"
import { mensajeDeError, pedirApi } from "@/lib/pedir-api"
import { MAX_IMPORT_FILE_BYTES, MAX_IMPORT_FILE_LABEL } from "@/lib/import-limits"

interface ImportModalProps {
  entityType: EntityImportType
  onClose: () => void
  onSuccess: () => void
}

interface PreviewRow {
  row: number
  data: any
  /** Values as they will be imported (numbers normalized). Only for valid rows. */
  parsed?: any
  valid: boolean
  error?: string
}

interface InvalidRowDetail {
  row: number
  error: string
  column?: string
}

interface ImportResults {
  total: number
  success: number
  skipped: number
  errors: number
  sinPrecio?: number
  errorDetails: Array<{ row: number; error: string; column?: string; data: any }>
  skippedDetails: Array<{ row: number; reason: string; data: any }>
}

export function ImportModal({ entityType, onClose, onSuccess }: ImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [step, setStep] = useState<'select' | 'preview' | 'importing' | 'results'>('select')
  const [file, setFile] = useState<File | null>(null)
  const [fileBase64, setFileBase64] = useState<string>("")
  const [preview, setPreview] = useState<PreviewRow[]>([])
  const [totalRows, setTotalRows] = useState(0)
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState(0)
  const [results, setResults] = useState<ImportResults | null>(null)
  const [error, setError] = useState<string>("")
  const [unmappedColumns, setUnmappedColumns] = useState<string[]>([])
  const [invalidRows, setInvalidRows] = useState(0)
  const [invalidDetails, setInvalidDetails] = useState<InvalidRowDetail[]>([])
  const [sinPrecio, setSinPrecio] = useState(0)

  const entityLabel = entityType === 'CLIENTES' ? 'Clientes' : entityType === 'SERVICIOS' ? 'Servicios' : 'Inventario'

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0]
    // El input conserva el value: si no lo limpiamos, re-elegir el MISMO
    // archivo no dispara change y el reintento queda en silencio total.
    e.target.value = ""
    if (!selectedFile) return

    setError("")

    const name = selectedFile.name.toLowerCase()
    const isCsv = name.endsWith('.csv') || selectedFile.type === 'text/csv'
    const isXlsx = name.endsWith('.xlsx') || selectedFile.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    const isLegacyXls = name.endsWith('.xls') && !isXlsx

    if (isLegacyXls) {
      setError('Formato .xls (Excel 97-2003) no soportado. Guardá el archivo como .xlsx o exportá a CSV desde Excel/LibreOffice.')
      return
    }
    if (!isCsv && !isXlsx) {
      setError('Formato de archivo no válido. Usá CSV o Excel (.xlsx)')
      return
    }

    // Mismo techo que aplica el servidor, del mismo lugar: ver
    // lib/import-limits.ts. Antes eran dos números distintos y el navegador
    // frenaba archivos que la API habría aceptado.
    if (selectedFile.size > MAX_IMPORT_FILE_BYTES) {
      setError(`El archivo excede el tamaño máximo de ${MAX_IMPORT_FILE_LABEL}`)
      return
    }

    setFile(selectedFile)

    // Convert to base64
    const reader = new FileReader()
    reader.onload = async () => {
      const base64 = reader.result?.toString().split(',')[1] || ''
      if (!base64) {
        setError('No se pudo leer el archivo. Verificá que no esté abierto en Excel y volvé a intentarlo.')
        setFile(null)
        return
      }
      setFileBase64(base64)

      // Get preview
      await getPreview(base64, selectedFile.type, selectedFile.name)
    }
    // Sin este handler, un archivo ilegible (abierto en Excel, unidad de red
    // desconectada, permisos) fallaba en silencio: sin error y sin request.
    reader.onerror = () => {
      setError('No se pudo leer el archivo. Verificá que no esté abierto en Excel y volvé a intentarlo.')
      setFile(null)
    }
    reader.readAsDataURL(selectedFile)
  }

  const getPreview = async (base64: string, mime: string, filename: string) => {
    try {
      const res = await fetch('/api/import/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file: base64,
          mime,
          filename,
          entityType,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Error al procesar archivo')
        setFile(null)
        setFileBase64('')
        return
      }

      setPreview(data.preview)
      setTotalRows(data.totalRows)
      setUnmappedColumns(data.unmappedColumns ?? [])
      setInvalidRows(data.invalidRows ?? 0)
      setInvalidDetails(data.invalidDetails ?? [])
      setSinPrecio(data.sinPrecio ?? 0)
      setStep('preview')
    } catch (error) {
      console.error('Error getting preview:', error)
      setError('Error al procesar archivo')
      setFile(null)
      setFileBase64('')
    }
  }

  const handleImport = async () => {
    if (!file || !fileBase64) return

    setImporting(true)
    setStep('importing')
    setProgress(0)

    // Simulate progress (since we can't track actual progress)
    const progressInterval = setInterval(() => {
      setProgress(prev => Math.min(prev + 10, 90))
    }, 500)

    try {
      const res = await fetch('/api/import/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file: fileBase64,
          mime: file.type,
          filename: file.name,
          entityType,
        }),
      })

      clearInterval(progressInterval)
      setProgress(100)

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Error al importar')
        setStep('preview')
        return
      }

      setResults(data.results)
      setStep('results')

      if (data.results.success > 0) {
        onSuccess()
      }
    } catch (error) {
      clearInterval(progressInterval)
      console.error('Error importing:', error)
      setError('Error al importar datos')
      setStep('preview')
    } finally {
      setImporting(false)
    }
  }

  const downloadTemplate = async () => {
    try {
      const res = await pedirApi(`/api/import/template/${entityType}`, undefined, 'No se pudo descargar la plantilla.')
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `plantilla_${entityType.toLowerCase()}.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      window.URL.revokeObjectURL(url)
    } catch (error) {
      setError(mensajeDeError(error, 'No se pudo descargar la plantilla.'))
    }
  }

  return (
    // Mientras se importa no se cierra: el archivo ya se está cargando y no se podría ver el resultado.
    <Dialog open onOpenChange={(abierto) => { if (!abierto && !importing) onClose() }}>
      <DialogContent className="max-w-4xl max-h-[90vh]" hideClose={importing}>
        <DialogHeader>
          <DialogTitle>Importar {entityLabel}</DialogTitle>
          <DialogDescription className="sr-only">
            Descargá la plantilla, subí el archivo y revisá los datos antes de importarlos.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          {error && (
            <div role="alert" className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-400 px-4 py-3 rounded-lg flex items-start gap-2">
              <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />
              <p className="text-sm">{error}</p>
            </div>
          )}

          {/* Step 1: Select File */}
          {step === 'select' && (
            <div className="space-y-4">
              <div>
                <Label>1. Descargá la plantilla</Label>
                <p className="text-sm text-muted-foreground mb-2">
                  Usá nuestra plantilla para asegurar el formato correcto
                </p>
                <Button
                  variant="outline"
                  onClick={downloadTemplate}
                  className="gap-2"
                >
                  <Download className="h-4 w-4" />
                  Descargar plantilla CSV
                </Button>
              </div>

              <div>
                <Label>2. Subí tu archivo</Label>
                <p className="text-sm text-muted-foreground mb-2">
                  Formatos aceptados: CSV, Excel (.xlsx)
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx"
                  onChange={handleFileSelect}
                  className="hidden"
                />
                <Button
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  className="gap-2"
                >
                  <Upload className="h-4 w-4" />
                  Seleccionar archivo
                </Button>
              </div>

              <div className="bg-muted p-4 rounded-lg space-y-2">
                <p className="text-sm font-medium">Información importante:</p>
                <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
                  <li>Los registros duplicados serán omitidos automáticamente</li>
                  {entityType === 'SERVICIOS' && (
                    <li>Columnas: nombre y precio (obligatorias); código, descripción, categoría y duración en minutos (opcionales). Sin código se numeran solos. Se omiten los servicios cuyo código o nombre ya existe.</li>
                  )}
                  <li>El archivo debe tener las columnas requeridas</li>
                  <li>Tamaño máximo: 5MB</li>
                </ul>
              </div>
            </div>
          )}

          {/* Step 2: Preview */}
          {step === 'preview' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">
                    {totalRows} registro{totalRows !== 1 ? 's' : ''} encontrado{totalRows !== 1 ? 's' : ''}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {file?.name}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setStep('select')
                    setFile(null)
                    setFileBase64('')
                    setPreview([])
                    setError("")
                    setUnmappedColumns([])
                    setInvalidRows(0)
                    setInvalidDetails([])
                    setSinPrecio(0)
                  }}
                >
                  Cambiar archivo
                </Button>
              </div>

              {unmappedColumns.length > 0 && (
                <div className="bg-yellow-50 dark:bg-yellow-950/30 border border-yellow-200 dark:border-yellow-800 text-yellow-800 dark:text-yellow-300 px-4 py-3 rounded-lg text-sm">
                  <p className="font-medium mb-1">Columnas ignoradas (no se pudieron mapear):</p>
                  <p className="text-xs">{unmappedColumns.join(', ')}</p>
                </div>
              )}

              {invalidRows > 0 && (
                <div className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-400 px-4 py-3 rounded-lg text-sm space-y-3">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />
                    <p>
                      {invalidRows} de {totalRows} fila{totalRows !== 1 ? 's' : ''} {invalidRows !== 1 ? 'tienen' : 'tiene'} errores y no se importarán.
                      El número de fila es el que ves en Excel o Google Sheets.
                    </p>
                  </div>
                  {invalidDetails.length > 0 && (
                    <>
                      <ul
                        className="max-h-56 overflow-y-auto rounded-md bg-white/60 dark:bg-black/20 border border-red-200 dark:border-red-800 divide-y divide-red-100 dark:divide-red-900"
                        aria-label="Filas con errores"
                      >
                        {invalidDetails.map((d) => (
                          <li key={d.row} className="px-3 py-2 text-xs">
                            <span className="font-semibold">Fila {d.row}:</span> {d.error}
                          </li>
                        ))}
                      </ul>
                      {invalidRows > invalidDetails.length && (
                        <p className="text-xs">
                          Mostrando las primeras {invalidDetails.length} de {invalidRows} filas con error. Corregí estas y volvé a subir el archivo para ver el resto.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              {entityType === 'SERVICIOS' && sinPrecio > 0 && (
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 px-4 py-3 rounded-lg text-sm">
                  <p>{sinPrecio} fila{sinPrecio !== 1 ? 's' : ''} sin precio — se importarán con precio $0. Podés completarlos después desde Servicios.</p>
                </div>
              )}

              {entityType === 'INVENTARIO' && sinPrecio > 0 && (
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 px-4 py-3 rounded-lg text-sm">
                  <p>{sinPrecio} fila{sinPrecio !== 1 ? 's' : ''} sin precio de venta — se importarán con precio $0. Podés completarlos después desde Importar → Actualizar precios y stock.</p>
                </div>
              )}

              <div>
                <Label>Vista previa (primeras 5 filas)</Label>
                <div className="mt-2 border rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-muted">
                        <tr>
                          <th className="px-4 py-2 text-left">Fila</th>
                          <th className="px-4 py-2 text-left">Estado</th>
                          <th className="px-4 py-2 text-left">Datos</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.map((row) => (
                          <tr key={row.row} className="border-t">
                            <td className="px-4 py-2">{row.row}</td>
                            <td className="px-4 py-2">
                              {row.valid ? (
                                <span className="flex items-center gap-1 text-success-text">
                                  <CheckCircle2 className="h-4 w-4" />
                                  Válido
                                </span>
                              ) : (
                                <span className="flex items-center gap-1 text-destructive-text">
                                  <AlertCircle className="h-4 w-4" />
                                  Error
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2">
                              {row.valid ? (
                                <span className="text-muted-foreground">
                                  {JSON.stringify(row.parsed ?? row.data).slice(0, 100)}...
                                </span>
                              ) : (
                                <span className="text-destructive-text text-xs">
                                  {row.error}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={onClose}>
                  Cancelar
                </Button>
                <Button onClick={handleImport} disabled={invalidRows > 0 && invalidRows === totalRows}>
                  Importar {totalRows} registro{totalRows !== 1 ? 's' : ''}
                </Button>
              </div>
            </div>
          )}

          {/* Step 3: Importing */}
          {step === 'importing' && (
            <div className="space-y-4 py-8">
              <div className="text-center">
                <FileSpreadsheet className="h-12 w-12 mx-auto mb-4 text-primary animate-pulse" />
                <p className="font-medium">Importando datos...</p>
                <p className="text-sm text-muted-foreground">
                  Esperá mientras procesamos el archivo
                </p>
              </div>
              <Progress value={progress} className="w-full" />
              <p className="text-center text-sm text-muted-foreground">
                {progress}%
              </p>
            </div>
          )}

          {/* Step 4: Results */}
          {step === 'results' && results && (
            <div className="space-y-4">
              <div className="text-center py-4">
                {results.success === 0 ? (
                  <>
                    <AlertCircle className="h-12 w-12 mx-auto mb-4 text-destructive-text" />
                    <p className="font-medium text-lg">No se importó ningún registro</p>
                  </>
                ) : results.errors > 0 || results.skipped > 0 ? (
                  <>
                    <AlertCircle className="h-12 w-12 mx-auto mb-4 text-warning-text" />
                    <p className="font-medium text-lg">Importación parcial</p>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-12 w-12 mx-auto mb-4 text-success-text" />
                    <p className="font-medium text-lg">Importación completada</p>
                  </>
                )}
              </div>

              {entityType === 'SERVICIOS' && !!results.sinPrecio && (
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 px-4 py-3 rounded-lg text-sm">
                  <p>{results.sinPrecio} servicio{results.sinPrecio !== 1 ? 's' : ''} importado{results.sinPrecio !== 1 ? 's' : ''} sin precio (precio $0)</p>
                </div>
              )}

              {entityType === 'INVENTARIO' && !!results.sinPrecio && (
                <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 px-4 py-3 rounded-lg text-sm">
                  <p>{results.sinPrecio} artículo{results.sinPrecio !== 1 ? 's' : ''} importado{results.sinPrecio !== 1 ? 's' : ''} sin precio de venta (precio $0)</p>
                </div>
              )}

              <div className="grid grid-cols-4 gap-4">
                <Card>
                  <CardContent className="pt-6 text-center">
                    <p className="text-2xl font-bold">{results.total}</p>
                    <p className="text-sm text-muted-foreground">Total</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-6 text-center">
                    <p className="text-2xl font-bold text-success-text">{results.success}</p>
                    <p className="text-sm text-muted-foreground">Exitosos</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-6 text-center">
                    <p className="text-2xl font-bold text-warning-text">{results.skipped}</p>
                    <p className="text-sm text-muted-foreground">Omitidos</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-6 text-center">
                    <p className="text-2xl font-bold text-destructive-text">{results.errors}</p>
                    <p className="text-sm text-muted-foreground">Errores</p>
                  </CardContent>
                </Card>
              </div>

              {(results.errors > 0 || results.skipped > 0) && (
                <div className="space-y-2">
                  <Label>Detalles</Label>
                  <div className="border rounded-lg max-h-64 overflow-y-auto">
                    {results.errorDetails.map((err) => (
                      <div key={`error-${err.row}`} className="p-3 border-b last:border-0 text-sm">
                        <p className="text-destructive-text font-medium">
                          Fila {err.row}: {err.error}
                        </p>
                        <p className="text-muted-foreground text-xs mt-1">
                          {JSON.stringify(err.data)}
                        </p>
                      </div>
                    ))}
                    {results.skippedDetails.map((skip) => (
                      <div key={`skip-${skip.row}`} className="p-3 border-b last:border-0 text-sm">
                        <p className="text-warning-text font-medium">
                          Fila {skip.row}: {skip.reason}
                        </p>
                        <p className="text-muted-foreground text-xs mt-1">
                          {JSON.stringify(skip.data)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <Button onClick={onClose}>
                  Cerrar
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

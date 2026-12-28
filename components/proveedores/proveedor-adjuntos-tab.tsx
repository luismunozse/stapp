"use client"

import { useRef, useState } from "react"
import useSWR from "swr"
import { toast } from "sonner"
import {
  FileText, FileSpreadsheet, FileImage, File as FileIcon, Trash2, Upload, Download,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { EmptyState } from "@/components/ui/empty-state"
import { FieldSectionLabel } from "@/components/ui/field-section-label"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"

interface Adjunto {
  id: string
  nombre: string
  descripcion: string | null
  fileUrl: string
  filePath: string
  mime: string | null
  sizeBytes: number | null
  createdAt: string
}

function fileIcon(mime: string | null) {
  if (!mime) return <FileIcon className="h-5 w-5" />
  if (mime === "application/pdf") return <FileText className="h-5 w-5 text-destructive-text" />
  if (mime.startsWith("image/")) return <FileImage className="h-5 w-5 text-info-text" />
  if (mime.includes("excel") || mime.includes("spreadsheet") || mime === "text/csv")
    return <FileSpreadsheet className="h-5 w-5 text-success-text" />
  return <FileIcon className="h-5 w-5" />
}

function fmtSize(n: number | null) {
  if (n == null) return ""
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

function fmtDate(iso: string, timezone: string) {
  return new Date(iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: timezone })
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      resolve(result.split(",")[1] || "")
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export function ProveedorAdjuntosTab({ proveedorId }: { proveedorId: string }) {
  const { confirm } = useModal()
  const { timezone } = useCurrency()
  const { data: adjuntos = [], error, mutate } = useSWR<Adjunto[]>(
    `/api/proveedores/${proveedorId}/adjuntos`,
    leerApi,
    { revalidateOnFocus: false }
  )

  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [nombre, setNombre] = useState("")
  const [descripcion, setDescripcion] = useState("")

  const handleUpload = async (file: File) => {
    setUploading(true)
    try {
      const base64 = await fileToBase64(file)
      const res = await fetch(`/api/proveedores/${proveedorId}/adjuntos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre: nombre.trim() || file.name,
          descripcion: descripcion.trim() || undefined,
          mime: file.type || "application/octet-stream",
          file: base64,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || "Error al subir archivo")
        return
      }
      toast.success("Archivo subido")
      setNombre("")
      setDescripcion("")
      if (fileInputRef.current) fileInputRef.current.value = ""
      mutate()
    } finally {
      setUploading(false)
    }
  }

  const remove = async (a: Adjunto) => {
    const ok = await confirm({
      title: `¿Eliminar "${a.nombre}"?`,
      description: "El archivo adjunto se borra y no se puede recuperar.",
      confirmText: "Eliminar",
      variant: "danger",
    })
    if (!ok) return
    try {
      await pedirApi(
        `/api/proveedores/${proveedorId}/adjuntos/${a.id}`,
        { method: "DELETE" },
        "No se pudo eliminar el archivo."
      )
      toast.success("Adjunto eliminado")
      mutate()
    } catch (err) {
      toast.error(mensajeDeError(err, "No se pudo eliminar el archivo."))
    }
  }

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="p-4 space-y-3">
          <FieldSectionLabel>Subir archivo</FieldSectionLabel>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="adjunto-nombre">Nombre (opcional)</Label>
              <Input
                id="adjunto-nombre"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej: Lista precios abril 2026"
                disabled={uploading}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adjunto-descripcion">Descripción (opcional)</Label>
              <Input
                id="adjunto-descripcion"
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                placeholder="Catálogo / lista / contrato..."
                disabled={uploading}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.xls,.xlsx,.csv,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleUpload(f)
              }}
            />
            <Button onClick={() => fileInputRef.current?.click()} disabled={uploading}>
              {uploading ? (
                <AroCarga className="h-4 w-4 mr-2" />
              ) : (
                <Upload className="h-4 w-4 mr-2" />
              )}
              {uploading ? "Subiendo..." : "Elegir archivo"}
            </Button>
            <p className="text-xs text-muted-foreground">
              PDF, imágenes, Excel, CSV. Hasta 10MB.
            </p>
          </div>
        </CardContent>
      </Card>

      {adjuntos.length === 0 && error ? (
        <ErrorDeCarga que="los archivos" error={error} onReintentar={() => mutate()} />
      ) : adjuntos.length === 0 ? (
        <EmptyState
          icon={Upload}
          title="Sin adjuntos"
          description="Subí la lista de precios o catálogo del proveedor."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="divide-y">
              {adjuntos.map((a) => (
                <div key={a.id} className="flex items-center gap-3 p-3">
                  <div className="shrink-0">{fileIcon(a.mime)}</div>
                  <div className="min-w-0 flex-1">
                    <a
                      href={a.fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-sm hover:text-primary truncate block"
                    >
                      {a.nombre}
                    </a>
                    {a.descripcion && <div className="text-xs text-muted-foreground truncate">{a.descripcion}</div>}
                    <div className="text-xs text-muted-foreground">
                      {fmtDate(a.createdAt, timezone)} · {fmtSize(a.sizeBytes)}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <Button variant="ghost" size="icon" className="h-8 w-8" asChild title="Descargar">
                      <a href={a.fileUrl} target="_blank" rel="noopener noreferrer" download aria-label={`Descargar ${a.nombre}`}>
                        <Download className="h-4 w-4" />
                      </a>
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => remove(a)} title="Eliminar" aria-label={`Eliminar ${a.nombre}`}>
                      <Trash2 className="h-4 w-4 text-destructive-text" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

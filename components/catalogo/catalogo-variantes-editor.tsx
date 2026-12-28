"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Plus, Trash2, Pencil, Layers, X, ImageOff } from "lucide-react"
import { toast } from "sonner"
import { subirImagenCatalogo } from "@/lib/catalogo/upload-imagen"
import { FotoPicker } from "./foto-picker"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { MoneyInput } from "@/components/ui/money-input"
import { parseMonto } from "@/lib/parse-money"

interface Variante {
  id: string
  etiqueta: string
  sku: string | null
  precio: number | null
  stock: number | null
  imagen_url: string | null
  activo: boolean
  orden: number
}

interface Props {
  itemId: string
}

export function CatalogoVariantesEditor({ itemId }: Props) {
  const [variantes, setVariantes] = useState<Variante[]>([])
  const [loading, setLoading] = useState(true)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [editing, setEditing] = useState<Variante | null>(null)
  const [creating, setCreating] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const data = await leerApi(`/api/catalogo/items/${itemId}/variantes`)
      setVariantes(data.variantes ?? [])
      setErrorCarga(null)
    } catch (err) {
      setErrorCarga(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [itemId])

  const handleDelete = async () => {
    if (!deletingId || deleting) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/catalogo/items/${itemId}/variantes/${deletingId}`, { method: "DELETE" })
      if (res.ok) {
        setVariantes((prev) => prev.filter((v) => v.id !== deletingId))
        toast.success("Variante eliminada")
      } else {
        toast.error("Error al eliminar")
      }
    } finally {
      setDeleting(false)
      setDeletingId(null)
    }
  }

  const toggleActivo = async (v: Variante) => {
    const next = !v.activo
    setVariantes((prev) => prev.map((x) => (x.id === v.id ? { ...x, activo: next } : x)))
    try {
      const res = await fetch(`/api/catalogo/items/${itemId}/variantes/${v.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activo: next }),
      })
      if (!res.ok) throw new Error()
    } catch {
      setVariantes((prev) => prev.map((x) => (x.id === v.id ? { ...x, activo: !next } : x)))
      toast.error("Error al actualizar")
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Layers className="h-4 w-4 text-muted-foreground" />
          <Label className="font-medium">Variantes</Label>
          <span className="text-xs text-muted-foreground">
            ({variantes.length}{variantes.length > 0 ? ` · ${variantes.filter((v) => v.activo).length} activas` : ""})
          </span>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setCreating(true)} className="gap-1.5">
          <Plus className="h-3 w-3" />
          Agregar
        </Button>
      </div>

      {!loading && errorCarga != null && variantes.length > 0 && (
        <ErrorDeCarga que="las variantes" error={errorCarga} conDatos onReintentar={load} />
      )}

      {loading ? (
        <div className="flex items-center justify-center py-4 text-muted-foreground">
          <AroCarga className="h-4 w-4" />
        </div>
      ) : errorCarga != null && variantes.length === 0 ? (
        <ErrorDeCarga que="las variantes" error={errorCarga} onReintentar={load} />
      ) : variantes.length === 0 ? (
        <p className="text-xs text-muted-foreground p-3 border rounded-md bg-muted/30">
          Sin variantes. Si el producto viene en distintas opciones (color, talle, capacidad), agregalas acá: tu cliente elige una al pedir.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {variantes.map((v) => (
            <li
              key={v.id}
              className={`flex items-center gap-2 rounded-md border p-2 text-sm ${
                v.activo ? "" : "opacity-60"
              }`}
            >
              <div className="h-10 w-10 rounded bg-muted overflow-hidden flex items-center justify-center shrink-0">
                {v.imagen_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={v.imagen_url} alt="" className="w-full h-full object-cover" />
                ) : (
                  <ImageOff className="h-3 w-3 text-muted-foreground" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">{v.etiqueta}</div>
                <div className="text-xs text-muted-foreground flex gap-2">
                  {v.sku && <span className="font-mono">{v.sku}</span>}
                  {v.precio != null && <span>${Number(v.precio).toLocaleString("es-AR")}</span>}
                  {v.stock != null && <span>Stock: {v.stock}</span>}
                </div>
              </div>
              <Switch checked={v.activo} onCheckedChange={() => toggleActivo(v)} aria-label={`Variante ${v.etiqueta} activa`} />
              <IconButton label={`Editar variante ${v.etiqueta}`} type="button" variant="ghost" className="h-7 w-7" onClick={() => setEditing(v)}>
                <Pencil className="h-3 w-3" />
              </IconButton>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={`Eliminar variante ${v.etiqueta}`}
                onClick={() => setDeletingId(v.id)}
              >
                <Trash2 className="h-3 w-3 text-destructive-text" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {(creating || editing) && (
        <VarianteForm
          itemId={itemId}
          variante={editing}
          onClose={() => { setCreating(false); setEditing(null) }}
          onSaved={() => { load(); setCreating(false); setEditing(null) }}
        />
      )}

      <ConfirmDialog
        open={!!deletingId}
        onOpenChange={(open) => !open && setDeletingId(null)}
        title="Eliminar variante"
        description="Esta acción no se puede deshacer."
        confirmText="Eliminar"
        variant="danger"
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  )
}

function VarianteForm({
  itemId,
  variante,
  onClose,
  onSaved,
}: {
  itemId: string
  variante: Variante | null
  onClose: () => void
  onSaved: () => void
}) {
  const [etiqueta, setEtiqueta] = useState(variante?.etiqueta ?? "")
  const [sku, setSku] = useState(variante?.sku ?? "")
  const [precio, setPrecio] = useState(variante?.precio != null ? String(variante.precio) : "")
  const [stock, setStock] = useState(variante?.stock != null ? String(variante.stock) : "")
  const [imagenUrl, setImagenUrl] = useState<string | null>(variante?.imagen_url ?? null)
  const [activo, setActivo] = useState(variante?.activo ?? true)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)

  const handleUpload = async (file: File) => {
    setUploading(true)
    try {
      setImagenUrl(await subirImagenCatalogo(file, "producto"))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo subir la foto")
    } finally {
      setUploading(false)
    }
  }

  const handleSave = async () => {
    if (!etiqueta.trim()) {
      toast.error("Escribí el nombre de la variante")
      return
    }
    if (precio.trim() && parseMonto(precio) === null) {
      toast.error("No se entiende el precio que escribiste. Revisalo.")
      return
    }
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        etiqueta: etiqueta.trim(),
        sku: sku.trim() || null,
        precio: parseMonto(precio),
        stock: stock ? Number(stock) : null,
        imagen_url: imagenUrl,
        activo,
      }
      const url = variante
        ? `/api/catalogo/items/${itemId}/variantes/${variante.id}`
        : `/api/catalogo/items/${itemId}/variantes`
      const res = await fetch(url, {
        method: variante ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Error al guardar")
      toast.success(variante ? "Variante actualizada" : "Variante creada")
      onSaved()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al guardar")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-md border bg-muted/30 p-3 space-y-3">
      <div className="flex items-center justify-between">
        <Label className="text-sm font-medium">{variante ? "Editar variante" : "Nueva variante"}</Label>
        <IconButton label="Cerrar" type="button" variant="ghost" className="h-6 w-6" onClick={onClose}>
          <X className="h-3 w-3" />
        </IconButton>
      </div>

      <div>
        <Label htmlFor="vetq" className="text-xs">Etiqueta *</Label>
        <Input
          id="vetq"
          value={etiqueta}
          onChange={(e) => setEtiqueta(e.target.value)}
          maxLength={80}
          placeholder="Ej: Negro 64GB"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="vsku" className="text-xs">SKU</Label>
          <Input id="vsku" value={sku} onChange={(e) => setSku(e.target.value)} maxLength={64} />
        </div>
        <div>
          <Label htmlFor="vstock" className="text-xs">Stock</Label>
          <Input
            id="vstock"
            type="number"
            min="0"
            step="1"
            value={stock}
            onChange={(e) => setStock(e.target.value)}
            placeholder="Sin control de stock"
          />
        </div>
      </div>

      <div>
        <Label htmlFor="vprecio" className="text-xs">Precio (solo si es distinto al del producto)</Label>
        <MoneyInput
          id="vprecio"
          value={parseMonto(precio)}
          onValueChange={(_, { texto }) => setPrecio(texto)}
          placeholder="El mismo del producto"
        />
      </div>

      <div className="flex items-center gap-2">
        <div className="w-16 h-16 rounded-md bg-muted overflow-hidden flex items-center justify-center border">
          {imagenUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imagenUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <ImageOff className="h-4 w-4 text-muted-foreground" />
          )}
        </div>
        <div className="flex flex-col gap-1">
          <FotoPicker
            onFiles={(files) => handleUpload(files[0])}
            loading={uploading}
            labelElegir={imagenUrl ? "Cambiar foto" : "Elegir foto"}
          />
          {imagenUrl && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setImagenUrl(null)}
              className="gap-1.5 text-destructive-text"
            >
              Quitar
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between">
        <Label htmlFor="vactiva" className="text-xs">Activa</Label>
        <Switch id="vactiva" checked={activo} onCheckedChange={setActivo} />
      </div>

      <div className="flex justify-end gap-2 pt-2 border-t">
        <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={saving}>
          Cancelar
        </Button>
        <Button type="button" size="sm" onClick={handleSave} disabled={saving || uploading} className="gap-1.5">
          {saving && <AroCarga className="h-3 w-3" />}
          Guardar
        </Button>
      </div>
    </div>
  )
}

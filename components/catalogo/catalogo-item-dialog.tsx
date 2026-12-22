"use client"

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Star, ChevronDown } from "lucide-react"
import { toast } from "sonner"
import type { CatalogoItem, CatalogoCategoria } from "@/types/database"
import { CatalogoVariantesEditor } from "./catalogo-variantes-editor"
import { TagsInput } from "./tags-input"
import { ImageGalleryInput } from "./image-gallery-input"
import type { Gallery } from "@/lib/catalogo/gallery"
import { subirImagenCatalogo } from "@/lib/catalogo/upload-imagen"
import { AroCarga } from "@/components/ui/spinner"

interface Props {
  item: CatalogoItem | null
  categorias: CatalogoCategoria[]
  open: boolean
  onClose: () => void
  onSaved: () => void
  tagSuggestions?: string[]
}

export function CatalogoItemDialog({ item, categorias, open, onClose, onSaved, tagSuggestions = [] }: Props) {
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)

  const [tipo, setTipo] = useState<"PRODUCTO" | "SERVICIO">("PRODUCTO")
  const [nombre, setNombre] = useState("")
  const [descripcion, setDescripcion] = useState("")
  const [categoriaId, setCategoriaId] = useState<string>("")
  const [precio, setPrecio] = useState<string>("")
  const [precioHasta, setPrecioHasta] = useState<string>("")
  const [precioLista, setPrecioLista] = useState<string>("")
  const [stock, setStock] = useState<string>("")
  const [imagenUrl, setImagenUrl] = useState<string | null>(null)
  const [activo, setActivo] = useState(true)
  const [destacado, setDestacado] = useState(false)
  const [etiquetas, setEtiquetas] = useState<string[]>([])
  const [imagenes, setImagenes] = useState<string[]>([])
  const [masOpciones, setMasOpciones] = useState(false)

  useEffect(() => {
    if (item) {
      setTipo(item.tipo)
      setNombre(item.nombre)
      setDescripcion(item.descripcion ?? "")
      setCategoriaId(item.categoria_id ?? "")
      setPrecio(item.precio != null ? String(item.precio) : "")
      setPrecioHasta(item.precio_hasta != null ? String(item.precio_hasta) : "")
      setPrecioLista(item.precio_lista != null ? String(item.precio_lista) : "")
      setStock(item.stock != null ? String(item.stock) : "")
      setImagenUrl(item.imagen_url ?? null)
      setActivo(item.activo)
      setDestacado(item.destacado ?? false)
      setEtiquetas(item.etiquetas ?? [])
      setImagenes((item.imagenes ?? []).filter((u) => u !== item.imagen_url))
      // Si ya usa alguna opción avanzada se muestran abiertas para que no queden escondidas.
      setMasOpciones(
        item.precio_hasta != null || item.precio_lista != null || (item.etiquetas ?? []).length > 0 || !!item.destacado
      )
    } else {
      setTipo("PRODUCTO")
      setNombre("")
      setDescripcion("")
      setCategoriaId("")
      setPrecio("")
      setPrecioHasta("")
      setPrecioLista("")
      setStock("")
      setImagenUrl(null)
      setActivo(true)
      setDestacado(false)
      setEtiquetas([])
      setImagenes([])
      setMasOpciones(false)
    }
  }, [item, open])

  const uploadFile = async (file: File): Promise<string> => {
    setUploading(true)
    try {
      return await subirImagenCatalogo(file, "producto")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo subir la foto")
      throw err
    } finally {
      setUploading(false)
    }
  }

  const handleSave = async () => {
    if (!nombre.trim()) {
      toast.error("Escribí el nombre del producto")
      return
    }

    const payload: Record<string, unknown> = {
      tipo,
      nombre: nombre.trim(),
      descripcion: descripcion.trim() || null,
      categoria_id: categoriaId || null,
      precio: precio ? Number(precio) : null,
      precio_hasta: precioHasta ? Number(precioHasta) : null,
      precio_lista: precioLista ? Number(precioLista) : null,
      imagen_url: imagenUrl,
      activo,
      destacado,
      etiquetas,
      imagenes,
    }

    if (tipo === "PRODUCTO" && !item?.inventario_id) {
      payload.stock = stock ? Number(stock) : null
    } else {
      // Servicio, o item linkeado a inventario: inventario es la fuente de verdad.
      payload.stock = null
    }

    setSaving(true)
    try {
      const url = item ? `/api/catalogo/items/${item.id}` : "/api/catalogo/items"
      const method = item ? "PUT" : "POST"
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Error al guardar")
      toast.success(item ? "Cambios guardados" : "Producto agregado al catálogo")
      onSaved()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al guardar")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{item ? "Editar producto" : "Nuevo producto"}</DialogTitle>
          <DialogDescription>
            Con foto, nombre y precio ya alcanza. El resto es opcional.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant={tipo === "PRODUCTO" ? "default" : "outline"}
              onClick={() => setTipo("PRODUCTO")}
            >
              Producto
            </Button>
            <Button
              type="button"
              variant={tipo === "SERVICIO" ? "default" : "outline"}
              onClick={() => setTipo("SERVICIO")}
            >
              Servicio
            </Button>
          </div>

          <div>
            <Label>Fotos</Label>
            <div className="mt-1.5">
              <ImageGalleryInput
                cover={imagenUrl}
                gallery={imagenes}
                uploading={uploading}
                onUpload={uploadFile}
                onChange={(next: Gallery) => {
                  setImagenUrl(next.cover)
                  setImagenes(next.gallery)
                }}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="nombre">Nombre *</Label>
            <Input id="nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={160} />
          </div>

          <div className="grid grid-cols-2 gap-3 items-start">
            <div>
              <Label htmlFor="precio">Precio</Label>
              <Input
                id="precio"
                type="text"
                inputMode="decimal"
                value={precio}
                onChange={(e) => setPrecio(e.target.value)}
                placeholder="Ej: 15000"
              />
              <p className="text-xs text-muted-foreground mt-1">Sin precio se muestra &quot;Consultar&quot;.</p>
            </div>
            {tipo === "PRODUCTO" && (
              <div>
                <Label htmlFor="stock">Stock</Label>
                {item?.inventario_id ? (
                  <>
                    <Input id="stock" type="text" value="Gestionado por Inventario" disabled readOnly />
                    <p className="text-xs text-muted-foreground mt-1">
                      Este ítem está vinculado a Inventario. El stock se administra desde ahí.
                    </p>
                  </>
                ) : (
                  <>
                    <Input
                      id="stock"
                      type="text"
                      inputMode="numeric"
                      value={stock}
                      onChange={(e) => setStock(e.target.value)}
                      placeholder="Sin control de stock"
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Vacío: no se controla. Con 0 se muestra agotado.
                      {item ? " Para venderlo en el POS, usá “Pasar a inventario” en el menú del producto." : ""}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>

          <div>
            <Label htmlFor="categoria">Categoría</Label>
            <select
              id="categoria"
              value={categoriaId}
              onChange={(e) => setCategoriaId(e.target.value)}
              className="mt-1 w-full h-10 rounded-md border bg-background px-3 text-sm"
            >
              <option value="">Sin categoría</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>{c.nombre}</option>
              ))}
            </select>
          </div>

          <div>
            <Label htmlFor="descripcion">Descripción</Label>
            <Textarea
              id="descripcion"
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="Contá qué incluye, medidas, colores, garantía…"
            />
          </div>

          <div className="rounded-md border">
            <button
              type="button"
              onClick={() => setMasOpciones((v) => !v)}
              aria-expanded={masOpciones}
              className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-medium"
            >
              <span>
                Más opciones
                <span className="ml-2 font-normal text-muted-foreground">
                  ofertas, etiquetas, destacar{item && tipo === "PRODUCTO" ? ", variantes" : ""}
                </span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${masOpciones ? "rotate-180" : ""}`} />
            </button>
            {masOpciones && (
              <div className="space-y-4 border-t p-3">
                <div className="grid grid-cols-2 gap-3 items-start">
                  <div>
                    <Label htmlFor="precio_lista">Precio anterior</Label>
                    <Input
                      id="precio_lista"
                      type="text"
                      inputMode="decimal"
                      value={precioLista}
                      onChange={(e) => setPrecioLista(e.target.value)}
                      placeholder="Para mostrar una oferta"
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Si es mayor que el precio, se muestra tachado con el descuento.
                    </p>
                  </div>
                  <div>
                    <Label htmlFor="precio_hasta">Precio hasta</Label>
                    <Input
                      id="precio_hasta"
                      type="text"
                      inputMode="decimal"
                      value={precioHasta}
                      onChange={(e) => setPrecioHasta(e.target.value)}
                      placeholder="Si el precio varía"
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Se muestra como &quot;Desde&quot; el precio.
                    </p>
                  </div>
                </div>

                <div>
                  <Label>Etiquetas</Label>
                  <div className="mt-1.5">
                    <TagsInput value={etiquetas} onChange={setEtiquetas} suggestions={tagSuggestions} />
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Ayudan a tus clientes a buscar. Escribí una y tocá Enter.
                  </p>
                </div>

                <div className="flex items-center justify-between">
                  <div className="flex items-start gap-2">
                    <Star className="h-4 w-4 text-yellow-500 mt-0.5" />
                    <div>
                      <Label htmlFor="destacado">Destacar</Label>
                      <p className="text-xs text-muted-foreground">Aparece primero, con la marca &quot;Destacado&quot;.</p>
                    </div>
                  </div>
                  <Switch id="destacado" checked={destacado} onCheckedChange={setDestacado} />
                </div>

                {item && tipo === "PRODUCTO" && (
                  <div className="pt-3 border-t">
                    <CatalogoVariantesEditor itemId={item.id} />
                  </div>
                )}
              </div>
            )}
          </div>

          {!item && tipo === "PRODUCTO" && (
            <p className="text-xs text-muted-foreground">
              ¿Tiene talles o colores? Guardalo y después sumale variantes desde &quot;Más opciones&quot;.
            </p>
          )}

          <div className="flex items-center justify-between">
            <div>
              <Label htmlFor="activo">Visible en el catálogo</Label>
              <p className="text-xs text-muted-foreground">Si lo apagás, tus clientes no lo ven.</p>
            </div>
            <Switch id="activo" checked={activo} onCheckedChange={setActivo} />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={handleSave} disabled={saving || uploading}>
            {saving && <AroCarga className="h-4 w-4 mr-1.5" />}
            {item ? "Guardar cambios" : "Agregar al catálogo"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

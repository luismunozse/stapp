"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  Settings,
  Plus,
  Trash2,
  GripVertical,
  Save,
  ChevronDown,
  ChevronUp,
} from "lucide-react"
import { useModal } from "@/contexts/modal-context"
import { useTiposDispositivo } from "@/hooks/use-tipos-dispositivo"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { AroCarga } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { esPreguntaDeFabrica } from "@/lib/ordenes/checklist-obligatorio"
import { leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"
import { cuantos } from "@/lib/ordenes/cuantos"

interface TemplateItem {
  id: string
  label: string
  tipo: string
  categoria: string
  opciones: string | null
  orden: number
  requerido: boolean
}

interface Template {
  id: string
  nombre: string
  activo: boolean
  items: TemplateItem[]
  tipoDispositivoId?: string | null
  tipoDispositivo?: { id: string; nombre: string; codigo: string } | null
  _count?: { checklists: number }
}

const categoriaOptions = [
  { value: "CONDICION_FISICA", label: "Condición física" },
  { value: "ACCESORIOS", label: "Accesorios" },
  { value: "FUNCIONAL", label: "Estado funcional" },
  { value: "OTRO", label: "Otros" },
]

const tipoOptions = [
  { value: "BOOLEAN", label: "Sí/No" },
  { value: "TEXT", label: "Texto libre" },
  { value: "SELECT", label: "Opciones" },
]

export function TemplateEditor() {
  const { confirm, showError } = useModal()
  const { tipos: tiposDispositivo } = useTiposDispositivo()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [templates, setTemplates] = useState<Template[]>([])
  const [selectedTemplate, setSelectedTemplate] = useState<Template | null>(null)
  const [newItemLabel, setNewItemLabel] = useState("")
  const [newItemTipo, setNewItemTipo] = useState("BOOLEAN")
  const [newItemCategoria, setNewItemCategoria] = useState("CONDICION_FISICA")
  const [newItemOpciones, setNewItemOpciones] = useState("")
  const [newItemRequerido, setNewItemRequerido] = useState(false)
  const [showNewTemplateForm, setShowNewTemplateForm] = useState(false)
  const [newTemplateName, setNewTemplateName] = useState("")
  const [newTemplateDeviceType, setNewTemplateDeviceType] = useState<string>("")
  const [creatingTemplate, setCreatingTemplate] = useState(false)
  const [guardandoItemId, setGuardandoItemId] = useState<string | null>(null)

  const [errorCarga, setErrorCarga] = useState<unknown>(null)

  const fetchTemplates = async () => {
    try {
      const data = await leerApi("/api/checklist-templates")
      setErrorCarga(null)
      setTemplates(data)
      if (data.length > 0 && !selectedTemplate) {
        setSelectedTemplate(data[0])
      }
    } catch (error) {
      setErrorCarga(error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchTemplates()
  }, [])

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTemplateName.trim()) return

    setCreatingTemplate(true)
    try {
      const res = await fetch("/api/checklist-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre: newTemplateName,
          tipoDispositivoId: newTemplateDeviceType && newTemplateDeviceType !== "all" ? newTemplateDeviceType : null,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al crear la plantilla")
        return
      }

      const template = await res.json()
      // Add device type info for display
      const effectiveDeviceType = newTemplateDeviceType && newTemplateDeviceType !== "all" ? newTemplateDeviceType : null
      const tipoInfo = effectiveDeviceType
        ? tiposDispositivo.find(t => t.id === effectiveDeviceType)
        : null
      const enriched = {
        ...template,
        items: [],
        tipoDispositivoId: effectiveDeviceType,
        tipoDispositivo: tipoInfo ? { id: tipoInfo.id, nombre: tipoInfo.nombre, codigo: tipoInfo.codigo } : null,
      }
      setTemplates((prev) => [enriched, ...prev])
      setSelectedTemplate(enriched)
      setShowNewTemplateForm(false)
      setNewTemplateName("")
      setNewTemplateDeviceType("")
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al crear la plantilla")
    } finally {
      setCreatingTemplate(false)
    }
  }

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedTemplate || !newItemLabel.trim()) return

    setSaving(true)
    try {
      const body: any = {
        label: newItemLabel,
        tipo: newItemTipo,
        categoria: newItemCategoria,
        requerido: newItemRequerido,
      }

      if (newItemTipo === "SELECT" && newItemOpciones.trim()) {
        body.opciones = JSON.stringify(
          newItemOpciones.split(",").map((o) => o.trim()).filter(Boolean)
        )
      }

      const res = await fetch(
        `/api/checklist-templates/${selectedTemplate.id}/items`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      )

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al agregar el ítem")
        return
      }

      const newItem = await res.json()
      const updatedItems = [...(selectedTemplate.items || []), newItem]
      setSelectedTemplate((prev) =>
        prev
          ? { ...prev, items: updatedItems }
          : null
      )
      setTemplates((prev) =>
        prev.map((t) =>
          t.id === selectedTemplate.id ? { ...t, items: updatedItems } : t
        )
      )
      setNewItemLabel("")
      setNewItemOpciones("")
      setNewItemRequerido(false)
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al agregar el ítem")
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteItem = async (itemId: string) => {
    if (!selectedTemplate) return

    const confirmed = await confirm({
      title: "Eliminar ítem",
      description: "¿Eliminar este ítem del checklist?",
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      variant: "danger",
    })

    if (!confirmed) return

    try {
      const res = await fetch(
        `/api/checklist-templates/${selectedTemplate.id}/items?itemId=${itemId}`,
        { method: "DELETE" }
      )

      if (!res.ok) {
        const error = await res.json().catch(() => ({}))
        await showError(error.error || "Error al eliminar el ítem")
        return
      }

      const updatedItems = selectedTemplate.items.filter((i) => i.id !== itemId)
      setSelectedTemplate((prev) =>
        prev
          ? { ...prev, items: updatedItems }
          : null
      )
      setTemplates((prev) =>
        prev.map((t) =>
          t.id === selectedTemplate.id ? { ...t, items: updatedItems } : t
        )
      )
    } catch (error) {
      console.error("Error:", error)
    }
  }

  const aplicarRequerido = (templateId: string, itemId: string, requerido: boolean) => {
    const conCambio = (t: Template): Template =>
      t.id === templateId
        ? { ...t, items: t.items.map((i) => (i.id === itemId ? { ...i, requerido } : i)) }
        : t
    setSelectedTemplate((prev) => (prev ? conCambio(prev) : null))
    setTemplates((prev) => prev.map(conCambio))
  }

  const handleToggleRequerido = async (itemId: string, requerido: boolean) => {
    if (!selectedTemplate) return
    const templateId = selectedTemplate.id

    setGuardandoItemId(itemId)
    aplicarRequerido(templateId, itemId, requerido)
    try {
      const res = await fetch(`/api/checklist-templates/${templateId}/items`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, requerido }),
      })
      if (!res.ok) {
        const error = await res.json().catch(() => ({}))
        aplicarRequerido(templateId, itemId, !requerido)
        await showError(error.error || "No se pudo guardar el cambio")
      }
    } catch (error) {
      console.error("Error:", error)
      aplicarRequerido(templateId, itemId, !requerido)
      await showError("No se pudo guardar el cambio. Revisá la conexión.")
    } finally {
      setGuardandoItemId(null)
    }
  }

  const handleMoveItem = async (itemId: string, direction: "up" | "down") => {
    if (!selectedTemplate) return

    const items = [...selectedTemplate.items]
    const index = items.findIndex((i) => i.id === itemId)
    if (index === -1) return
    if (direction === "up" && index === 0) return
    if (direction === "down" && index === items.length - 1) return

    const newIndex = direction === "up" ? index - 1 : index + 1
    const temp = items[index]
    items[index] = items[newIndex]
    items[newIndex] = temp

    // Update orden values
    const reorderedItems = items.map((item, i) => ({
      id: item.id,
      orden: i,
    }))

    const updatedItems = items.map((item, i) => ({ ...item, orden: i }))
    setSelectedTemplate((prev) =>
      prev ? { ...prev, items: updatedItems } : null
    )
    setTemplates((prev) =>
      prev.map((t) =>
        t.id === selectedTemplate.id ? { ...t, items: updatedItems } : t
      )
    )

    try {
      await pedirApi(
        `/api/checklist-templates/${selectedTemplate.id}/items`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: reorderedItems }),
        },
        "No se pudo guardar el orden de los ítems."
      )
    } catch (error) {
      // El orden ya se veía cambiado: se vuelve al guardado para no mostrar algo que no quedó.
      const anteriores = selectedTemplate.items
      setSelectedTemplate((prev) =>
        prev?.id === selectedTemplate.id ? { ...prev, items: anteriores } : prev
      )
      setTemplates((prev) =>
        prev.map((t) => (t.id === selectedTemplate.id ? { ...t, items: anteriores } : t))
      )
      await showError(mensajeDeError(error, "No se pudo guardar el orden de los ítems."))
    }
  }

  const handleDeleteTemplate = async () => {
    if (!selectedTemplate) return

    const confirmed = await confirm({
      title: "Eliminar plantilla",
      description: `¿Eliminar la plantilla "${selectedTemplate.nombre}"? Esta acción no se puede deshacer.`,
      confirmText: "Eliminar",
      cancelText: "Cancelar",
      variant: "danger",
    })

    if (!confirmed) return

    try {
      const res = await fetch(
        `/api/checklist-templates/${selectedTemplate.id}`,
        { method: "DELETE" }
      )

      if (!res.ok) {
        const error = await res.json().catch(() => ({}))
        await showError(error.error || "Error al eliminar la plantilla")
        return
      }

      const remaining = templates.filter((t) => t.id !== selectedTemplate.id)
      setTemplates(remaining)
      setSelectedTemplate(remaining[0] ?? null)
    } catch (error) {
      console.error("Error:", error)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="py-8 flex items-center justify-center">
          <AroCarga className="h-6 w-6 text-muted-foreground" />
        </CardContent>
      </Card>
    )
  }

  // Sin las plantillas reales no se ofrece crear otra: parecería que no hay ninguna.
  if (errorCarga && templates.length === 0) {
    return (
      <Card>
        <CardContent className="py-2">
          <ErrorDeCarga que="las plantillas" error={errorCarga} onReintentar={fetchTemplates} />
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Settings className="h-5 w-5" />
                Plantillas de checklist
              </CardTitle>
              <CardDescription>
                Configurá los ítems que van a aparecer en el checklist de recepción
              </CardDescription>
            </div>
            <Button
              variant="outline"
              onClick={() => setShowNewTemplateForm(true)}
            >
              <Plus className="mr-2 h-4 w-4" />
              Nueva plantilla
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {showNewTemplateForm && (
            <form
              onSubmit={handleCreateTemplate}
              className="flex flex-col gap-3 mb-4 p-3 bg-muted rounded-lg"
            >
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  aria-label="Nombre de la plantilla"
                  placeholder="Nombre de la plantilla..."
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  disabled={creatingTemplate}
                  className="flex-1"
                />
                <Select value={newTemplateDeviceType} onValueChange={setNewTemplateDeviceType}>
                  <SelectTrigger aria-label="Tipo de equipo de la plantilla" className="w-full sm:w-48">
                    <SelectValue placeholder="Todos los tipos" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">General (todos los tipos)</SelectItem>
                    {tiposDispositivo.map((tipo) => (
                      <SelectItem key={tipo.id} value={tipo.id}>
                        {tipo.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={creatingTemplate || !newTemplateName.trim()}>
                  {creatingTemplate ? (
                    <AroCarga className="h-4 w-4" />
                  ) : (
                    "Crear"
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => { setShowNewTemplateForm(false); setNewTemplateDeviceType("") }}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          )}

          {templates.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">
              No hay plantillas configuradas. Creá una para empezar.
            </p>
          ) : (
            <div className="flex gap-2 flex-wrap">
              {templates.map((template) => (
                <Button
                  key={template.id}
                  variant={
                    selectedTemplate?.id === template.id ? "default" : "outline"
                  }
                  size="sm"
                  onClick={() => setSelectedTemplate(template)}
                  className="flex h-auto min-h-9 py-1.5 max-w-full flex-wrap items-center justify-start gap-1 whitespace-normal text-left"
                >
                  {template.nombre}
                  {template.tipoDispositivo && (
                    <Badge className="ml-1 text-xs" variant="secondary">
                      {template.tipoDispositivo.nombre}
                    </Badge>
                  )}
                  {!template.tipoDispositivoId && (
                    <Badge className="ml-1 text-xs" variant="outline">
                      General
                    </Badge>
                  )}
                  {template.activo && (
                    <Badge className="ml-1 bg-green-100 text-green-800" variant="outline">
                      Activo
                    </Badge>
                  )}
                </Button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {selectedTemplate && (
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>{selectedTemplate.nombre}</CardTitle>
                <CardDescription>
                  {selectedTemplate.items.length} ítems configurados
                  {selectedTemplate._count?.checklists
                    ? ` - Usado en ${cuantos(selectedTemplate._count.checklists, "orden", "órdenes")}`
                    : ""}
                </CardDescription>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleDeleteTemplate}
                disabled={selectedTemplate._count?.checklists! > 0}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Eliminar plantilla
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Lista de items existentes */}
            {selectedTemplate.items.length > 0 && (
              <div className="space-y-2">
                {selectedTemplate.items
                  .sort((a, b) => a.orden - b.orden)
                  .map((item, index) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 p-3 border rounded-lg bg-background"
                    >
                      <div className="flex flex-col gap-1">
                        <IconButton
                          label="Subir ítem"
                          variant="ghost"
                          className="h-6 w-6"
                          onClick={() => handleMoveItem(item.id, "up")}
                          disabled={index === 0}
                        >
                          <ChevronUp className="h-4 w-4" />
                        </IconButton>
                        <IconButton
                          label="Bajar ítem"
                          variant="ghost"
                          className="h-6 w-6"
                          onClick={() => handleMoveItem(item.id, "down")}
                          disabled={index === selectedTemplate.items.length - 1}
                        >
                          <ChevronDown className="h-4 w-4" />
                        </IconButton>
                      </div>
                      <div className="flex-1">
                        <div className="font-medium">{item.label}</div>
                        <div className="text-xs text-muted-foreground flex gap-2">
                          <Badge variant="outline" className="text-xs">
                            {tipoOptions.find((t) => t.value === item.tipo)?.label}
                          </Badge>
                          <Badge variant="outline" className="text-xs">
                            {categoriaOptions.find((c) => c.value === item.categoria)
                              ?.label}
                          </Badge>
                        </div>
                        <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-sm">
                          <Switch
                            checked={item.requerido}
                            onCheckedChange={(v) => handleToggleRequerido(item.id, v)}
                            disabled={guardandoItemId === item.id}
                            aria-label={`${item.label}: obligatorio`}
                          />
                          {item.requerido ? "Obligatorio" : "Opcional"}
                        </label>
                        {item.requerido && !selectedTemplate.tipoDispositivoId && esPreguntaDeFabrica(item.label) && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Solo frena la orden en celulares, tablets y computadoras.
                          </p>
                        )}
                      </div>
                      <IconButton
                        label="Eliminar ítem"
                        variant="ghost"
                        onClick={() => handleDeleteItem(item.id)}
                        className="text-destructive-text hover:bg-destructive/10"
                      >
                        <Trash2 className="h-4 w-4" />
                      </IconButton>
                    </div>
                  ))}
              </div>
            )}

            {/* Formulario para agregar nuevo item */}
            <form
              onSubmit={handleAddItem}
              className="space-y-4 p-4 border rounded-lg bg-muted/50"
            >
              <h4 className="font-medium">Agregar nuevo ítem</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="col-span-1 sm:col-span-2">
                  <Label htmlFor="label">Etiqueta</Label>
                  <Input
                    id="label"
                    value={newItemLabel}
                    onChange={(e) => setNewItemLabel(e.target.value)}
                    placeholder="Ej: Pantalla con rayones"
                    disabled={saving}
                  />
                </div>
                <div>
                  <Label htmlFor="tipo">Tipo de respuesta</Label>
                  <Select
                    value={newItemTipo}
                    onValueChange={setNewItemTipo}
                    disabled={saving}
                  >
                    <SelectTrigger aria-label="Tipo de respuesta">
                      <SelectValue placeholder="Seleccionar tipo" />
                    </SelectTrigger>
                    <SelectContent>
                      {tipoOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="categoria">Categoría</Label>
                  <Select
                    value={newItemCategoria}
                    onValueChange={setNewItemCategoria}
                    disabled={saving}
                  >
                    <SelectTrigger aria-label="Categoría">
                      <SelectValue placeholder="Seleccionar categoría" />
                    </SelectTrigger>
                    <SelectContent>
                      {categoriaOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {newItemTipo === "SELECT" && (
                  <div className="col-span-1 sm:col-span-2">
                    <Label htmlFor="opciones">
                      Opciones (separadas por coma)
                    </Label>
                    <Input
                      id="opciones"
                      value={newItemOpciones}
                      onChange={(e) => setNewItemOpciones(e.target.value)}
                      placeholder="Ej: Bueno, Regular, Malo"
                      disabled={saving}
                    />
                  </div>
                )}
                <div className="col-span-1 sm:col-span-2 flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="requerido"
                    checked={newItemRequerido}
                    onChange={(e) => setNewItemRequerido(e.target.checked)}
                    disabled={saving}
                    className="h-4 w-4"
                  />
                  <Label htmlFor="requerido" className="cursor-pointer">
                    Obligatorio
                  </Label>
                </div>
              </div>
              <Button type="submit" disabled={saving || !newItemLabel.trim()}>
                {saving ? (
                  <AroCarga className="mr-2 h-4 w-4" />
                ) : (
                  <Plus className="mr-2 h-4 w-4" />
                )}
                Agregar ítem
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

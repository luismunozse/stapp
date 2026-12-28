"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  Smartphone,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  Power,
  PowerOff,
  Settings,
} from "lucide-react"
import { useModal } from "@/contexts/modal-context"
import { TipoConfigEditor } from "@/components/configuracion/tipo-config-editor"
import { confirmarSalida } from "@/lib/cambios-sin-guardar"
import type { TipoDispositivoCustom, TipoDispositivoConfig } from "@/types"
import { AroCarga } from "@/components/ui/spinner"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"

export function TiposDispositivoEditor() {
  const te = useTextosEquipo()
  const { confirm, showError } = useModal()
  const [loading, setLoading] = useState(true)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const [tipos, setTipos] = useState<TipoDispositivoCustom[]>([])
  const [showForm, setShowForm] = useState(false)
  const [editingConfigId, setEditingConfigId] = useState<string | null>(null)

  // Form state
  const [codigo, setCodigo] = useState("")
  const [nombre, setNombre] = useState("")
  const [prefijoOrden, setPrefijoOrden] = useState("")

  const fetchTipos = async () => {
    try {
      setTipos(await leerApi("/api/tipos-dispositivo?soloActivos=false&incluirTodos=true"))
      setErrorCarga(null)
    } catch (error) {
      console.error("Error:", error)
      setErrorCarga(error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchTipos()
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!codigo.trim() || !nombre.trim() || !prefijoOrden.trim()) return

    setSaving(true)
    try {
      const res = await fetch("/api/tipos-dispositivo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          codigo: codigo.toUpperCase().replace(/\s+/g, "_"),
          nombre,
          prefijoOrden: prefijoOrden.toUpperCase(),
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al crear tipo")
        return
      }

      const nuevoTipo = await res.json()
      setTipos((prev) => [...prev, nuevoTipo])
      setCodigo("")
      setNombre("")
      setPrefijoOrden("")
      setShowForm(false)
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al crear tipo")
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActivo = async (tipo: TipoDispositivoCustom) => {
    try {
      const res = await fetch(`/api/tipos-dispositivo/${tipo.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activo: !tipo.activo }),
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al actualizar tipo")
        return
      }

      setTipos((prev) =>
        prev.map((t) => (t.id === tipo.id ? { ...t, activo: !t.activo } : t))
      )
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al actualizar tipo")
    }
  }

  const handleDelete = async (tipo: TipoDispositivoCustom) => {
    const confirmed = await confirm({
      title: tipo.esBase ? "Desactivar tipo" : "Eliminar tipo",
      description: tipo.esBase
        ? `¿Desactivar el tipo "${tipo.nombre}"? Podrás reactivarlo después.`
        : `¿Eliminar el tipo "${tipo.nombre}"?`,
      confirmText: tipo.esBase ? "Desactivar" : "Eliminar",
      cancelText: "Cancelar",
      variant: "danger",
    })

    if (!confirmed) return

    try {
      const res = await fetch(`/api/tipos-dispositivo/${tipo.id}`, {
        method: "DELETE",
      })

      if (!res.ok) {
        const error = await res.json()
        await showError(error.error || "Error al eliminar tipo")
        return
      }

      const result = await res.json()
      if (result.desactivado) {
        setTipos((prev) =>
          prev.map((t) => (t.id === tipo.id ? { ...t, activo: false } : t))
        )
      } else {
        setTipos((prev) => prev.filter((t) => t.id !== tipo.id))
      }
    } catch (error) {
      console.error("Error:", error)
      await showError("Error al eliminar tipo")
    }
  }

  const handleMoveItem = async (tipoId: string, direction: "up" | "down") => {
    const items = [...tipos].sort((a, b) => a.orden - b.orden)
    const index = items.findIndex((t) => t.id === tipoId)
    if (index === -1) return
    if (direction === "up" && index === 0) return
    if (direction === "down" && index === items.length - 1) return

    const newIndex = direction === "up" ? index - 1 : index + 1
    const temp = items[index]
    items[index] = items[newIndex]
    items[newIndex] = temp

    // Update local state immediately
    const reordered = items.map((item, i) => ({ ...item, orden: i }))
    setTipos(reordered)

    // Update in backend
    const guardarOrden = (id: string, orden: number) =>
      pedirApi(
        `/api/tipos-dispositivo/${id}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orden }),
        },
        "No se pudo guardar el orden."
      )
    try {
      await guardarOrden(tipoId, newIndex)
      await guardarOrden(items[index].id, index)
    } catch (error) {
      setTipos(tipos)
      await showError(mensajeDeError(error, "No se pudo guardar el orden."))
    }
  }

  const handleSaveConfig = async (tipoId: string, config: TipoDispositivoConfig) => {
    const res = await fetch(`/api/tipos-dispositivo/${tipoId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config }),
    })

    if (!res.ok) {
      const error = await res.json()
      await showError(error.error || "Error al guardar la configuración")
      throw new Error("Save failed")
    }

    setTipos((prev) =>
      prev.map((t) => (t.id === tipoId ? { ...t, config } : t))
    )
    setEditingConfigId(null)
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

  if (errorCarga) {
    return (
      <Card>
        <CardContent className="py-4">
          <ErrorDeCarga
            que={`los tipos de ${te.equipo}`}
            error={errorCarga}
            onReintentar={() => {
              setLoading(true)
              void fetchTipos()
            }}
          />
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
                <Smartphone className="h-5 w-5" />
                Tipos de {te.equipo}
              </CardTitle>
              <CardDescription>
                Administrá los tipos de {te.equipo} disponibles para tu organización
              </CardDescription>
            </div>
            <Button onClick={() => setShowForm(!showForm)}>
              <Plus className="mr-2 h-4 w-4" />
              Nuevo tipo
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {showForm && (
            <form
              onSubmit={handleSubmit}
              className="space-y-4 p-4 border rounded-lg bg-muted/50"
            >
              <h4 className="font-medium">Agregar nuevo tipo</h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="nombre">Nombre</Label>
                  <Input
                    id="nombre"
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    placeholder="Ej: Impresora"
                    disabled={saving}
                  />
                </div>
                <div>
                  <Label htmlFor="codigo">Código</Label>
                  <Input
                    id="codigo"
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value.toUpperCase())}
                    placeholder="Ej: IMPRESORA"
                    disabled={saving}
                    className="uppercase"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    Solo letras, números y guion bajo
                  </p>
                </div>
                <div>
                  <Label htmlFor="prefijo">Prefijo para órdenes</Label>
                  <Input
                    id="prefijo"
                    value={prefijoOrden}
                    onChange={(e) => setPrefijoOrden(e.target.value.toUpperCase())}
                    placeholder="Ej: IMP"
                    disabled={saving}
                    maxLength={10}
                    className="uppercase"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    Se usará en el código de orden
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={saving || !nombre.trim() || !codigo.trim() || !prefijoOrden.trim()}>
                  {saving ? (
                    <AroCarga className="mr-2 h-4 w-4" />
                  ) : (
                    <Plus className="mr-2 h-4 w-4" />
                  )}
                  Agregar tipo
                </Button>
                <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>
                  Cancelar
                </Button>
              </div>
            </form>
          )}

          {tipos.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">
              No hay tipos de {te.equipo} configurados.
            </p>
          ) : (
            <div className="space-y-2">
              {tipos
                .sort((a, b) => a.orden - b.orden)
                .map((tipo, index) => (
                  <div key={tipo.id} className="space-y-2">
                  <div
                    className={`flex items-center gap-2 p-3 border rounded-lg ${
                      tipo.activo ? "bg-background" : "bg-muted/50 opacity-60"
                    }`}
                  >
                    <div className="flex flex-col gap-1">
                      <IconButton
                        label="Subir tipo"
                        variant="ghost"
                        className="h-6 w-6"
                        onClick={() => handleMoveItem(tipo.id, "up")}
                        disabled={index === 0}
                      >
                        <ChevronUp className="h-4 w-4" />
                      </IconButton>
                      <IconButton
                        label="Bajar tipo"
                        variant="ghost"
                        className="h-6 w-6"
                        onClick={() => handleMoveItem(tipo.id, "down")}
                        disabled={index === tipos.length - 1}
                      >
                        <ChevronDown className="h-4 w-4" />
                      </IconButton>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium flex flex-wrap items-center gap-x-2 gap-y-1">
                        {tipo.nombre}
                        {tipo.esBase && (
                          <Badge variant="secondary" className="text-xs">
                            Base
                          </Badge>
                        )}
                        {!tipo.activo && (
                          <Badge variant="outline" className="text-xs text-muted-foreground">
                            Inactivo
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground flex flex-wrap gap-x-2 mt-1">
                        <span>Código: {tipo.codigo}</span>
                        <span>|</span>
                        <span>Prefijo: {tipo.prefijoOrden}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={async () => {
                          if (await confirmarSalida()) setEditingConfigId(editingConfigId === tipo.id ? null : tipo.id)
                        }}
                        title="Configurar campos, accesorios, marcas..."
                        aria-label={`Configurar ${tipo.nombre}`}
                        className={editingConfigId === tipo.id ? "bg-primary/10" : ""}
                      >
                        <Settings className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleToggleActivo(tipo)}
                        title={tipo.activo ? "Desactivar" : "Activar"}
                        aria-label={`${tipo.activo ? "Desactivar" : "Activar"} ${tipo.nombre}`}
                      >
                        {tipo.activo ? (
                          <Power className="h-4 w-4 text-success-text" />
                        ) : (
                          <PowerOff className="h-4 w-4 text-muted-foreground" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleDelete(tipo)}
                        className="text-destructive-text hover:text-destructive-text hover:bg-destructive/10"
                        title={tipo.esBase ? "Desactivar tipo" : "Eliminar tipo"}
                        aria-label={`Eliminar ${tipo.nombre}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  {editingConfigId === tipo.id && (
                    <TipoConfigEditor
                      tipoId={tipo.id}
                      tipoNombre={tipo.nombre}
                      config={tipo.config || {}}
                      onSave={(config) => handleSaveConfig(tipo.id, config)}
                      onClose={() => setEditingConfigId(null)}
                    />
                  )}
                </div>
                ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

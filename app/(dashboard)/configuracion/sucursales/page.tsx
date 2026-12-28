"use client"

import { useState, useEffect, useCallback } from "react"
import { PageShell } from "@/components/ui/page-shell"
import { SectionHeader } from "@/components/ui/section-header"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { SucursalWhatsAppCard } from "@/components/configuracion/sucursal-whatsapp-card"
import { Plus, Pencil, Trash2, Store, Star } from "lucide-react"
import { toast } from "sonner"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"

interface Sucursal {
  id: string
  nombre: string
  codigo: string | null
  direccion: string | null
  telefono: string | null
  notas: string | null
  principal: boolean
  activo: boolean
  createdAt: string
}

export default function SucursalesPage() {
  const [sucursales, setSucursales] = useState<Sucursal[]>([])
  const [loading, setLoading] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Sucursal | null>(null)
  const [archiveId, setArchiveId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [nombre, setNombre] = useState("")
  const [codigo, setCodigo] = useState("")
  const [direccion, setDireccion] = useState("")
  const [telefono, setTelefono] = useState("")
  const [notas, setNotas] = useState("")
  const [principal, setPrincipal] = useState(false)
  const [activo, setActivo] = useState(true)
  const [error, setError] = useState("")

  const [errorCarga, setErrorCarga] = useState<unknown>(null)

  const fetchSucursales = useCallback(async () => {
    setLoading(true)
    try {
      const json = await leerApi("/api/sucursales?includeInactive=true")
      setSucursales(json.data || [])
      setErrorCarga(null)
    } catch (err) {
      setErrorCarga(err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchSucursales()
  }, [fetchSucursales])

  const openNew = () => {
    setEditing(null)
    setNombre("")
    setCodigo("")
    setDireccion("")
    setTelefono("")
    setNotas("")
    setPrincipal(false)
    setActivo(true)
    setError("")
    setDialogOpen(true)
  }

  const openEdit = (s: Sucursal) => {
    setEditing(s)
    setNombre(s.nombre)
    setCodigo(s.codigo || "")
    setDireccion(s.direccion || "")
    setTelefono(s.telefono || "")
    setNotas(s.notas || "")
    setPrincipal(s.principal)
    setActivo(s.activo)
    setError("")
    setDialogOpen(true)
  }

  const handleSave = async () => {
    setError("")
    if (!nombre.trim()) {
      setError("Nombre requerido")
      return
    }
    setSaving(true)
    try {
      const body = {
        nombre: nombre.trim(),
        codigo: codigo.trim() || null,
        direccion: direccion.trim() || null,
        telefono: telefono.trim() || null,
        notas: notas.trim() || null,
        principal,
        ...(editing ? { activo } : {}),
      }
      const res = editing
        ? await fetch(`/api/sucursales/${editing.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          })
        : await fetch("/api/sucursales", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          })
      if (!res.ok) {
        const d = await res.json()
        // Gate de plan: el mensaje del backend ya trae el CTA ("Subí a Pro...").
        throw new Error(d.error || "Error al guardar")
      }
      setDialogOpen(false)
      fetchSucursales()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al guardar")
    } finally {
      setSaving(false)
    }
  }

  const handleArchive = async () => {
    if (!archiveId) return
    setSaving(true)
    try {
      await pedirApi(`/api/sucursales/${archiveId}`, { method: "DELETE" }, "No se pudo archivar la sucursal")
      setArchiveId(null)
      fetchSucursales()
    } catch (err) {
      // HAS_DATA (409): el mensaje del servidor sugiere desactivar en vez de archivar.
      toast.error(mensajeDeError(err, "No se pudo archivar la sucursal"))
    } finally {
      setSaving(false)
    }
  }

  const activos = sucursales.filter((s) => s.activo)
  const inactivos = sucursales.filter((s) => !s.activo)

  return (
    <PageShell
      title="Sucursales"
      description="Locales físicos de tu negocio. Órdenes, ventas y caja se separan por sucursal; el personal se asigna a una."
      icon={Store}
      backHref="/configuracion"
      backLabel="Volver a configuración"
      actions={
        <Button onClick={openNew}>
          <Plus className="h-4 w-4 mr-1" /> Nueva
        </Button>
      }
    >

      {!!errorCarga && sucursales.length > 0 && (
        <ErrorDeCarga que="las sucursales" error={errorCarga} conDatos onReintentar={fetchSucursales} />
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <AroCarga className="h-6 w-6 text-muted-foreground" />
        </div>
      ) : errorCarga && sucursales.length === 0 ? (
        <ErrorDeCarga que="las sucursales" error={errorCarga} onReintentar={fetchSucursales} />
      ) : (
        <div className="space-y-4">
          <SucursalList items={activos} onEdit={openEdit} onArchive={(id) => setArchiveId(id)} />
          {inactivos.length > 0 && (
            <section className="space-y-3 pt-2">
              <SectionHeader title="Archivadas" className="text-muted-foreground" />
              <SucursalList items={inactivos} onEdit={openEdit} onArchive={() => {}} muted />
            </section>
          )}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Editar sucursal" : "Nueva sucursal"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <label htmlFor="suc-nombre" className="text-sm font-medium">Nombre</label>
              <Input id="suc-nombre"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej: Casa Central, Sucursal Norte"
                className="mt-1"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="suc-codigo" className="text-sm font-medium">Código (opcional)</label>
                <Input id="suc-codigo"
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value)}
                  placeholder="CENTRO"
                  className="mt-1"
                />
              </div>
              <div>
                <label htmlFor="suc-telefono" className="text-sm font-medium">Teléfono (opcional)</label>
                <Input id="suc-telefono"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="+54 11 5555-5555"
                  className="mt-1"
                />
              </div>
            </div>
            <div>
              <label htmlFor="suc-direccion" className="text-sm font-medium">Dirección (opcional)</label>
              <Input id="suc-direccion"
                value={direccion}
                onChange={(e) => setDireccion(e.target.value)}
                placeholder="Av. Siempre Viva 742"
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="suc-notas" className="text-sm font-medium">Notas (opcional)</label>
              <Input id="suc-notas"
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Horarios, encargado, etc."
                className="mt-1"
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <div className="text-sm font-medium flex items-center gap-1.5">
                  <Star className="h-3.5 w-3.5 text-warning-text" />
                  Principal
                </div>
                <div className="text-xs text-muted-foreground">
                  Solo una puede ser principal. Es el default cuando una operación no especifica sucursal.
                </div>
              </div>
              <Switch
                aria-label="Sucursal principal"
                checked={principal}
                onCheckedChange={setPrincipal}
                disabled={!!editing && editing.principal}
              />
            </div>
            {editing && !editing.principal && (
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <div className="text-sm font-medium">Activa</div>
                  <div className="text-xs text-muted-foreground">
                    Desactivada no aparece en selectores ni recibe nuevas operaciones.
                  </div>
                </div>
                <Switch aria-label="Sucursal activa" checked={activo} onCheckedChange={setActivo} />
              </div>
            )}
            {error && <p role="alert" className="text-sm text-destructive-text">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving && <AroCarga className="h-4 w-4 mr-1" />}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!archiveId}
        onOpenChange={(o) => !o && setArchiveId(null)}
        title="Archivar sucursal"
        description="Sólo se puede archivar si no tiene órdenes ni personal asignado. Si los tiene, desactivala en su lugar."
        confirmText="Archivar"
        cancelText="Cancelar"
        variant="danger"
        loading={saving}
        onConfirm={handleArchive}
      />
    </PageShell>
  )
}

function SucursalList({
  items,
  onEdit,
  onArchive,
  muted,
}: {
  items: Sucursal[]
  onEdit: (s: Sucursal) => void
  onArchive: (id: string) => void
  muted?: boolean
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-4">
        Sin sucursales
      </p>
    )
  }
  return (
    <div className="space-y-2">
      {items.map((s) => (
        <div key={s.id} className="space-y-2">
          <div
            className={`flex items-center justify-between p-3 rounded-lg border ${muted ? "opacity-60" : ""}`}
          >
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <Store className="h-4 w-4 text-muted-foreground shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium truncate">{s.nombre}</span>
                  {s.principal && (
                    <Badge variant="outline" className="text-xs gap-1 border-warning/40 text-warning-text">
                      <Star className="h-2.5 w-2.5" /> Principal
                    </Badge>
                  )}
                  {s.codigo && (
                    <Badge variant="secondary" className="text-xs">{s.codigo}</Badge>
                  )}
                </div>
                {(s.direccion || s.telefono || s.notas) && (
                  <div className="text-xs text-muted-foreground truncate">
                    {[s.direccion, s.telefono, s.notas].filter(Boolean).join(" · ")}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <IconButton label="Editar sucursal" variant="ghost" onClick={() => onEdit(s)}>
                <Pencil className="h-3.5 w-3.5" />
              </IconButton>
              {!s.principal && s.activo && (
                <IconButton
                  label="Archivar sucursal"
                  variant="ghost"
                  onClick={() => onArchive(s.id)}
                  className="text-destructive-text hover:text-destructive-text"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </IconButton>
              )}
            </div>
          </div>
          {!muted && s.activo && <SucursalWhatsAppCard sucursalId={s.id} />}
        </div>
      ))}
    </div>
  )
}

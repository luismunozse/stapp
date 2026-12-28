"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Archive, RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useSuperadminMutation } from "@/hooks/use-superadmin-fetch"
import { DELETION_REASON, graceEndsAt } from "@/lib/account-deletion/state"
import { formatDate } from "@/lib/utils"
import type { OrganizationDetail } from "@/types/superadmin"

interface OrgArchivadaProps {
  organization: OrganizationDetail
  onUpdated: () => void
}

/** Lo que se puede hacer con un taller archivado. Reemplaza a las acciones rápidas. */
export function OrgArchivada({ organization, onUpdated }: OrgArchivadaProps) {
  const router = useRouter()
  const { mutate, loading } = useSuperadminMutation()
  const [restaurarAbierto, setRestaurarAbierto] = useState(false)
  const [borrarAbierto, setBorrarAbierto] = useState(false)
  const [slug, setSlug] = useState("")

  const { deleted_at, deleted_by, archived_reason, deletion_requested_at } = organization

  const restaurar = () =>
    mutate(`/api/superadmin/organizations/${organization.id}/restore`, {
      method: "POST",
      successMessage: "Organización restaurada",
      onSuccess: () => {
        setRestaurarAbierto(false)
        onUpdated()
      },
    })

  const borrar = () =>
    mutate(`/api/superadmin/organizations/${organization.id}?hard=true`, {
      method: "DELETE",
      body: { confirmSlug: slug },
      successMessage: "Organización borrada definitivamente",
      onSuccess: () => router.push("/superadmin/organizaciones"),
    })

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 text-sm">
          <Archive className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-medium">
              Archivada{deleted_at && ` el ${formatDate(deleted_at)}`}
              {deleted_by && ` por ${deleted_by}`}
            </p>
            {deletion_requested_at ? (
              <p className="text-muted-foreground">
                El taller pidió la baja. Se borra definitivamente desde el {formatDate(graceEndsAt(deletion_requested_at))}.
              </p>
            ) : (
              <p className="text-muted-foreground">Sus usuarios no pueden entrar. Los datos se conservan.</p>
            )}
            {archived_reason && archived_reason !== DELETION_REASON && (
              <p className="text-muted-foreground">Motivo: {archived_reason}</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setRestaurarAbierto(true)}>
            <RotateCcw className="mr-1.5 h-4 w-4" />
            Restaurar
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="text-destructive-text"
            onClick={() => {
              setSlug("")
              setBorrarAbierto(true)
            }}
          >
            <Trash2 className="mr-1.5 h-4 w-4" />
            Borrar definitivamente
          </Button>
        </div>
      </CardContent>

      <ConfirmDialog
        open={restaurarAbierto}
        onOpenChange={setRestaurarAbierto}
        title={`Restaurar ${organization.nombre}`}
        description="Sus usuarios vuelven a entrar con los mismos datos. El débito automático no se reactiva: si había pagado, conserva su plan hasta el fin del período y después tiene que suscribirse de nuevo."
        confirmText="Restaurar"
        variant="default"
        icon={RotateCcw}
        loading={loading}
        onConfirm={restaurar}
      />

      <Dialog open={borrarAbierto} onOpenChange={setBorrarAbierto}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Borrar {organization.nombre} definitivamente</DialogTitle>
            <DialogDescription>
              Se borran sus órdenes, clientes, ventas, fotos y usuarios. No se puede deshacer. Para confirmar,
              escribí{" "}
              <code className="rounded bg-muted px-1 font-mono text-xs">{organization.slug}</code>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label htmlFor="borrar-slug">Slug de la organización</Label>
            <Input
              id="borrar-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder={organization.slug}
              autoComplete="off"
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setBorrarAbierto(false)} disabled={loading}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={borrar} loading={loading} disabled={loading || slug !== organization.slug}>
              Borrar definitivamente
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

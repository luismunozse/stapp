"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Save } from "lucide-react"
import { toast } from "sonner"
import { AroCarga } from "@/components/ui/spinner"

interface PersonalInfoProps {
  initialName: string
  email: string
  role: string
  onNameUpdated: (newName: string) => void
}

export function PersonalInfo({ initialName, email, role, onNameUpdated }: PersonalInfoProps) {
  const router = useRouter()
  const [nombre, setNombre] = useState(initialName)
  const [saving, setSaving] = useState(false)

  const hasChanges = nombre.trim() !== initialName

  const handleSave = async () => {
    if (!nombre.trim() || nombre.trim().length < 2) {
      toast.error("El nombre debe tener al menos 2 caracteres")
      return
    }

    setSaving(true)
    try {
      const res = await fetch("/api/users/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nombre: nombre.trim() }),
      })
      const data = await res.json()

      if (!res.ok) {
        toast.error(data.error || "Error al actualizar")
        return
      }

      toast.success("Nombre actualizado")
      // Pasamos el nombre nuevo al padre para que pueda usarlo
      // explícitamente al llamar update() de NextAuth (más confiable que
      // depender del refetch de la sesión sin args).
      onNameUpdated(nombre.trim())
      // Invalidar el router cache para que los Server Components que leen
      // session.user.name (ej. dashboard "Bienvenido, X") se re-rendericen
      // con el nombre nuevo en la próxima navegación. Sin esto, Next.js
      // sirve el RSC cacheado de la visita anterior con el nombre viejo.
      router.refresh()
    } catch {
      toast.error("Error al actualizar")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Información personal</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="nombre">Nombre</Label>
          <Input
            id="nombre"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="Tu nombre"
            maxLength={100}
          />
        </div>

        <div className="space-y-2">
          <Label>Email</Label>
          <p className="text-sm text-muted-foreground px-3 py-2 bg-muted rounded-md">
            {email}
          </p>
        </div>

        <div className="space-y-2">
          <Label>Rol</Label>
          <div>
            <Badge variant="secondary">{role}</Badge>
          </div>
        </div>

        {hasChanges && (
          <Button onClick={handleSave} disabled={saving} size="sm">
            {saving ? (
              <AroCarga className="mr-2 h-4 w-4" />
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            Guardar cambios
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

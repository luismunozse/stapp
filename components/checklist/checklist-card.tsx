"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ClipboardCheck, Plus } from "lucide-react"
import { ChecklistForm } from "./checklist-form"
import { ChecklistView } from "./checklist-view"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { AroCarga } from "@/components/ui/spinner"
import { leerApi } from "@/lib/pedir-api"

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
  items: TemplateItem[]
}

interface Checklist {
  id: string
  ordenId: string
  templateId: string
  valores: Record<string, boolean | string | null>
  notas: string | null
  createdAt: string
  updatedAt: string
  firmaCliente: string | null
  firmaMime: string | null
  template: Template
}

interface ChecklistCardProps {
  ordenId: string
  /** Solo mirar (p. ej. como evidencia al decidir un reclamo): sin crear ni editar. */
  soloLectura?: boolean
}

export function ChecklistCard({ ordenId, soloLectura = false }: ChecklistCardProps) {
  const [loading, setLoading] = useState(true)
  const [checklist, setChecklist] = useState<Checklist | null>(null)
  const [template, setTemplate] = useState<Template | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)

  const fetchChecklist = async () => {
    try {
      const data = await leerApi(`/api/ordenes/${ordenId}/checklist`)
      setErrorCarga(null)
      // Merge template into checklist so ChecklistView can access checklist.template
      if (data.checklist && data.template) {
        setChecklist({ ...data.checklist, template: data.template })
      } else {
        setChecklist(data.checklist)
      }
      setTemplate(data.template)
    } catch (error) {
      setErrorCarga(error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchChecklist()
  }, [ordenId])

  const handleSuccess = () => {
    setShowForm(false)
    setIsEditing(false)
    fetchChecklist()
  }

  const handleCancel = () => {
    setShowForm(false)
    setIsEditing(false)
  }

  const handleEdit = () => {
    setIsEditing(true)
    setShowForm(true)
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="py-6 flex items-center justify-center">
          <AroCarga className="h-5 w-5 text-muted-foreground" />
        </CardContent>
      </Card>
    )
  }

  // Sin esto, una falla de red se leía como "no se completó el checklist".
  if (errorCarga && !checklist) {
    return (
      <Card>
        <CardContent className="py-2">
          <ErrorDeCarga que="el checklist" error={errorCarga} onReintentar={fetchChecklist} />
        </CardContent>
      </Card>
    )
  }

  // Si hay checklist y no estamos editando, mostrar vista
  if (checklist && !showForm) {
    return <ChecklistView checklist={checklist} onEdit={soloLectura ? undefined : handleEdit} />
  }

  if (soloLectura) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5" />
            Checklist de recepción
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="py-4 text-center text-sm text-muted-foreground">No se completó el checklist en la recepción.</p>
        </CardContent>
      </Card>
    )
  }

  // Si estamos mostrando el formulario (crear o editar)
  if (showForm && template) {
    return (
      <ChecklistForm
        ordenId={ordenId}
        template={checklist ? checklist.template : template}
        initialValues={checklist?.valores}
        initialNotas={checklist?.notas || ""}
        initialFirma={checklist?.firmaCliente}
        initialFirmaMime={checklist?.firmaMime}
        isEditing={isEditing}
        onSuccess={handleSuccess}
        onCancel={handleCancel}
      />
    )
  }

  // No hay checklist ni template configurado
  if (!template) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5" />
            Checklist de recepción
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground text-center py-4">
            No hay una plantilla de checklist configurada.
            <br />
            Configurá una en Configuración &gt; Checklist.
          </p>
        </CardContent>
      </Card>
    )
  }

  // No hay checklist, mostrar boton para crear
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ClipboardCheck className="h-5 w-5" />
          Checklist de recepción
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-center py-4">
          <p className="text-muted-foreground mb-4">
            No hay checklist registrado para esta orden
          </p>
          <Button onClick={() => setShowForm(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Crear checklist
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

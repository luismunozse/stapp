"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Save, Bell, Mail, Package, ChevronRight } from "lucide-react"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import Link from "next/link"
import { ESTADOS_AVISABLES } from "@/lib/notifications/avisos-estado"
import { getEstadoOrdenLabel } from "@/lib/estado-orden-ui"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { useCambiosSinGuardar } from "@/hooks/use-cambios-sin-guardar"
import { leerApi } from "@/lib/pedir-api"

interface NotificationConfig {
  notificacionesEmail: boolean
  notificacionesWhatsapp: boolean
  /** Solo lectura. null: no se pudo averiguar. */
  whatsappConectado?: boolean | null
  diasRecordatorio: number
  notifStockBajo: boolean
  avisosEstadoOmitidos: string[]
}

interface NotificationSettingsProps {
  allowEdit?: boolean
}

export function NotificationSettings({ allowEdit = true }: NotificationSettingsProps) {
  const te = useTextosEquipo()
  const [config, setConfig] = useState<NotificationConfig | null>(null)
  const [guardada, setGuardada] = useState<NotificationConfig | null>(null)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{
    type: "success" | "error"
    text: string
  } | null>(null)

  useEffect(() => {
    fetchConfig()
  }, [])

  useCambiosSinGuardar(allowEdit && config !== null && JSON.stringify(config) !== JSON.stringify(guardada))

  const fetchConfig = async () => {
    try {
      const data = await leerApi("/api/notificaciones/config")
      const leida = { ...data, avisosEstadoOmitidos: data.avisosEstadoOmitidos ?? [] }
      setConfig(leida)
      setGuardada(leida)
      setErrorCarga(null)
    } catch (error) {
      console.error("Error fetching config:", error)
      setErrorCarga(error)
    } finally {
      setLoading(false)
    }
  }

  const handleSave = async () => {
    if (!config) return

    setSaving(true)
    setMessage(null)

    try {
      const res = await fetch("/api/notificaciones/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      })

      if (res.ok) {
        setGuardada(config)
        setMessage({ type: "success", text: "Configuración guardada" })
        setTimeout(() => setMessage(null), 3000)
      } else {
        const error = await res.json()
        setMessage({ type: "error", text: error.error || "Error al guardar" })
      }
    } catch (error) {
      setMessage({ type: "error", text: "Error al guardar la configuración" })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" />
            Notificaciones
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="text-muted-foreground">Cargando...</div>
        </CardContent>
      </Card>
    )
  }

  if (!config) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" />
            Notificaciones
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ErrorDeCarga
            que="los avisos"
            error={errorCarga}
            onReintentar={() => {
              setLoading(true)
              void fetchConfig()
            }}
          />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="p-4 sm:p-6">
        <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
          <Bell className="h-4 w-4 sm:h-5 sm:w-5" />
          Notificaciones
        </CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          Configurá cómo y cuándo se envían las notificaciones
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 sm:p-6 pt-0 space-y-4 sm:space-y-6">
        {message && (
          <div
            className={`px-3 sm:px-4 py-2 sm:py-3 rounded text-xs sm:text-sm ${
              message.type === "success"
                ? "bg-success-50 dark:bg-success/15 border border-success-200 dark:border-success/30 text-success-text"
                : "bg-destructive/10 dark:bg-destructive/15 border border-destructive/30 text-destructive-text"
            }`}
          >
            {message.text}
          </div>
        )}

        <div className="flex items-center justify-between p-3 sm:p-4 border rounded-lg gap-3">
          <div className="flex items-start gap-2 sm:gap-3 min-w-0">
            <Mail className="h-4 w-4 sm:h-5 sm:w-5 text-info-text mt-0.5 shrink-0" />
            <div className="min-w-0">
              <Label htmlFor="aviso-email" className="text-sm sm:text-base">Email</Label>
              <p className="text-xs sm:text-sm text-muted-foreground">
                Emails al cambiar estado, presupuesto, garantía, etc.
              </p>
            </div>
          </div>
          <label className={`relative inline-flex items-center shrink-0 ${allowEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}>
            <input
              type="checkbox"
              id="aviso-email"
              checked={config.notificacionesEmail}
              onChange={(e) =>
                setConfig({ ...config, notificacionesEmail: e.target.checked })
              }
              disabled={!allowEdit}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-muted peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-info-200 dark:peer-focus:ring-info/30 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-info-600"></div>
          </label>
        </div>

        <div className="flex items-center justify-between p-3 sm:p-4 border rounded-lg gap-3">
          <div className="flex items-start gap-2 sm:gap-3 min-w-0">
            <WhatsAppIcon className="h-4 w-4 sm:h-5 sm:w-5 text-success-text mt-0.5 shrink-0" />
            <div className="min-w-0">
              <Label htmlFor="aviso-whatsapp" className="text-sm sm:text-base">WhatsApp</Label>
              <p className="text-xs sm:text-sm text-muted-foreground">
                Mensajes al cliente cuando cambia su orden
              </p>
              {config.notificacionesWhatsapp && config.whatsappConectado === false && (
                <p className="mt-1 text-xs sm:text-sm text-warning-text">
                  Tu WhatsApp no está conectado, así que los mensajes no salen solos: quedan en el historial de cada orden
                  para que los mandes vos.{" "}
                  <Link href="/configuracion/whatsapp" className="font-medium underline">
                    Conectar WhatsApp
                  </Link>
                </p>
              )}
            </div>
          </div>
          <label className={`relative inline-flex items-center shrink-0 ${allowEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}>
            <input
              type="checkbox"
              id="aviso-whatsapp"
              checked={config.notificacionesWhatsapp}
              onChange={(e) =>
                setConfig({
                  ...config,
                  notificacionesWhatsapp: e.target.checked,
                })
              }
              disabled={!allowEdit}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-muted peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-green-300 dark:peer-focus:ring-green-800 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-green-600"></div>
          </label>
        </div>

        <div className="p-3 sm:p-4 border rounded-lg">
          <p id="aviso-estados" className="text-sm sm:text-base font-medium leading-none">Avisar al cliente cuando la orden pasa a</p>
          <p className="text-xs sm:text-sm text-muted-foreground mb-3">
            Destildá los estados en los que no querés mandarle mensaje. Vale para WhatsApp y email.
            El presupuesto con monto y los avisos de garantía salen igual.
          </p>
          <div role="group" aria-labelledby="aviso-estados" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {ESTADOS_AVISABLES.map((estado) => {
              const id = `aviso-estado-${estado}`
              const avisa = !config.avisosEstadoOmitidos.includes(estado)
              return (
                <div key={estado} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id={id}
                    checked={avisa}
                    disabled={!allowEdit}
                    className="h-4 w-4 rounded border-border accent-primary"
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        avisosEstadoOmitidos: e.target.checked
                          ? config.avisosEstadoOmitidos.filter((e) => e !== estado)
                          : [...config.avisosEstadoOmitidos, estado],
                      })
                    }
                  />
                  <Label htmlFor={id} className="text-sm font-normal cursor-pointer">
                    {getEstadoOrdenLabel(estado)}
                  </Label>
                </div>
              )
            })}
          </div>
        </div>

        <div className="flex items-center justify-between p-3 sm:p-4 border rounded-lg gap-3">
          <div className="flex items-start gap-2 sm:gap-3 min-w-0">
            <Package className="h-4 w-4 sm:h-5 sm:w-5 text-destructive-text mt-0.5 shrink-0" />
            <div className="min-w-0">
              <Label htmlFor="aviso-stock-bajo" className="text-sm sm:text-base">Stock bajo</Label>
              <p className="text-xs sm:text-sm text-muted-foreground">
                Te avisamos en STApp cuando un producto baja de su mínimo. Un aviso por día y por producto.
              </p>
            </div>
          </div>
          <label className={`relative inline-flex items-center shrink-0 ${allowEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}>
            <input
              type="checkbox"
              id="aviso-stock-bajo"
              checked={config.notifStockBajo}
              onChange={(e) =>
                setConfig({ ...config, notifStockBajo: e.target.checked })
              }
              disabled={!allowEdit}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-muted peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-destructive/20 dark:peer-focus:ring-destructive/30 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-destructive"></div>
          </label>
        </div>

        <div className="p-3 sm:p-4 border rounded-lg">
          <Label htmlFor="aviso-dias-retiro" className="text-sm sm:text-base">Recordatorio de retiro</Label>
          <p className="text-xs sm:text-sm text-muted-foreground mb-3">
            Recordatorio si el cliente no retira su {te.equipo}
          </p>
          <div className="flex items-center gap-2">
            <Input
              id="aviso-dias-retiro"
              type="number"
              min="1"
              max="30"
              value={config.diasRecordatorio}
              onChange={(e) =>
                setConfig({
                  ...config,
                  diasRecordatorio: parseInt(e.target.value) || 3,
                })
              }
              disabled={!allowEdit}
              className="w-20 sm:w-24"
            />
            <span className="text-xs sm:text-sm text-muted-foreground">días</span>
          </div>
        </div>

        <Link
          href="/configuracion/plantillas-whatsapp"
          className="flex items-center justify-between p-3 sm:p-4 border rounded-lg hover:bg-muted/50 transition-colors gap-3"
        >
          <div className="flex items-start gap-2 sm:gap-3 min-w-0">
            <WhatsAppIcon className="h-4 w-4 sm:h-5 sm:w-5 text-success-text mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-medium leading-none">Plantillas de WhatsApp</p>
              <p className="text-xs sm:text-sm text-muted-foreground">
                Personalizá los mensajes por tipo (ventas, órdenes, turnos, etc.)
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        </Link>

        <Button onClick={handleSave} disabled={saving || !allowEdit} className="w-full">
          <Save className="mr-2 h-4 w-4" />
          {saving ? "Guardando..." : "Guardar configuración"}
        </Button>
      </CardContent>
    </Card>
  )
}

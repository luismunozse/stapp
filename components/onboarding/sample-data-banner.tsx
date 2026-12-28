"use client"

import { useState } from "react"
import { AlertTriangle, CheckCircle2, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AroCarga } from "@/components/ui/spinner"
import { mensajeDeError, pedirApi } from "@/lib/pedir-api"

const ERROR = "No pudimos borrar los datos de ejemplo. Probá de nuevo."

export function SampleDataBanner({ puedeBorrar }: { puedeBorrar: boolean }) {
  const [visible, setVisible] = useState(true)
  const [cleaning, setCleaning] = useState(false)
  const [resultado, setResultado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (!visible) return null

  const handleClean = async () => {
    setCleaning(true)
    setError(null)
    try {
      const res = await pedirApi("/api/onboarding/sample-data", { method: "DELETE" }, ERROR)
      setResultado((await res.json()).message)
    } catch (err) {
      setError(mensajeDeError(err, ERROR))
    } finally {
      setCleaning(false)
    }
  }

  const Icono = resultado ? CheckCircle2 : AlertTriangle

  // En lg baja un poco: arriba a la derecha está la barra fija.
  return (
    <div className="mb-4 flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning-50 px-4 py-3 text-sm text-warning-text sm:flex-row sm:items-center sm:justify-between lg:mt-8">
      <div className="flex items-start gap-2">
        <Icono className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p role="status">
            {resultado ?? (
              <>
                Estás viendo <strong>datos de ejemplo</strong>.
                {puedeBorrar && " Borralos cuando quieras empezar con los tuyos."}
              </>
            )}
          </p>
          {error && (
            <p role="alert" className="mt-1 text-destructive-text">
              {error}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {resultado ? (
          <Button variant="outline" size="sm" className="text-foreground" onClick={() => window.location.reload()}>
            Listo
          </Button>
        ) : (
          <>
            {puedeBorrar && (
              <Button variant="outline" size="sm" className="text-foreground" onClick={handleClean} disabled={cleaning}>
                {cleaning ? <AroCarga className="mr-1 h-3 w-3" /> : <Trash2 className="mr-1 h-3 w-3" />}
                {cleaning ? "Borrando…" : "Limpiar datos de ejemplo"}
              </Button>
            )}
            <button
              type="button"
              aria-label="Cerrar aviso"
              onClick={() => setVisible(false)}
              className="flex h-9 w-9 items-center justify-center rounded-md hover:bg-warning/15"
            >
              <X className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
    </div>
  )
}

"use client"

import { useCallback, useEffect, useState } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { AroCarga } from "@/components/ui/spinner"
import { useCambiosSinGuardar } from "@/hooks/use-cambios-sin-guardar"
import { leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"

const LABELS: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TRANSFERENCIA: "Transferencia",
  TARJETA_DEBITO: "Tarjeta débito",
  TARJETA_CREDITO: "Tarjeta crédito",
  MERCADOPAGO: "MercadoPago",
  CUENTA_CORRIENTE: "Cuenta corriente",
  OTRO: "Otro",
}

interface Recargo {
  metodo: string
  porcentaje: number
}

export function RecargosMetodoForm() {
  const [recargos, setRecargos] = useState<Recargo[] | null>(null)
  const [guardados, setGuardados] = useState<Recargo[] | null>(null)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null)

  const cargar = useCallback(async () => {
    setErrorCarga(null)
    try {
      const d = await leerApi("/api/configuracion/recargos-metodo")
      setRecargos(d.recargos ?? [])
      setGuardados(d.recargos ?? [])
    } catch (err) {
      setErrorCarga(err)
    }
  }, [])

  useEffect(() => {
    void cargar()
  }, [cargar])

  useCambiosSinGuardar(recargos !== null && JSON.stringify(recargos) !== JSON.stringify(guardados))

  const setPct = (metodo: string, value: number) =>
    setRecargos((prev) =>
      prev?.map((r) => (r.metodo === metodo ? { ...r, porcentaje: value } : r)) ?? prev
    )

  const guardar = async () => {
    setSaving(true)
    setMsg(null)
    try {
      await pedirApi(
        "/api/configuracion/recargos-metodo",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ recargos }),
        },
        "No se pudieron guardar los recargos"
      )
      setGuardados(recargos)
      setMsg({ type: "success", text: "Recargos guardados" })
    } catch (err) {
      setMsg({ type: "error", text: mensajeDeError(err, "No se pudieron guardar los recargos") })
    } finally {
      setSaving(false)
    }
  }

  if (errorCarga) {
    return <ErrorDeCarga que="los recargos" error={errorCarga} onReintentar={() => void cargar()} />
  }

  if (!recargos) {
    return (
      <div className="flex max-w-md items-center justify-center py-10" role="status">
        <AroCarga className="h-5 w-5 text-muted-foreground" />
        <span className="sr-only">Cargando los recargos…</span>
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-md">
      {msg && (
        <div
          role={msg.type === "error" ? "alert" : "status"}
          className={`px-4 py-3 rounded text-sm ${
            msg.type === "success"
              ? "bg-success-50 dark:bg-success/15 border border-success-200 dark:border-success/30 text-success-600 dark:text-success-500"
              : "bg-destructive/10 border border-destructive/30 text-destructive-text"
          }`}
        >
          {msg.text}
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        El porcentaje sube el precio de la venta para ese método de pago (ingreso real, no interés bancario).
        Dejá en 0 los métodos sin recargo.
      </p>

      <div className="space-y-3">
        {recargos.map((r) => (
          <div key={r.metodo} className="flex items-center justify-between gap-3">
            <Label className="text-sm">{LABELS[r.metodo] ?? r.metodo}</Label>
            <div className="flex items-center gap-1">
              <Input
                type="number"
                min={0}
                step="0.01"
                value={r.porcentaje}
                onChange={(e) => setPct(r.metodo, parseFloat(e.target.value) || 0)}
                className="w-24 text-right"
                aria-label={`Recargo ${LABELS[r.metodo] ?? r.metodo}`}
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
          </div>
        ))}
      </div>

      <Button onClick={guardar} disabled={saving}>
        {saving ? "Guardando…" : "Guardar"}
      </Button>
    </div>
  )
}

"use client"

import { useCallback, useEffect, useState } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { TERMINOS } from "@/lib/terminologia"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { AroCarga } from "@/components/ui/spinner"
import { useCambiosSinGuardar } from "@/hooks/use-cambios-sin-guardar"
import { leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"

export function VocabularioForm() {
  const [overrides, setOverrides] = useState<Record<string, string>>({})
  const [guardados, setGuardados] = useState<Record<string, string> | null>(null)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [resuelto, setResuelto] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setErrorCarga(null)
    try {
      const d = await leerApi("/api/configuracion")
      setResuelto(d.terminologia || {})
      setOverrides(d.terminologiaOverrides || {})
      setGuardados(d.terminologiaOverrides || {})
    } catch (err) {
      setErrorCarga(err)
    }
  }, [])

  useEffect(() => {
    void cargar()
  }, [cargar])

  useCambiosSinGuardar(
    guardados !== null && TERMINOS.some((t) => (overrides[t.key] ?? "").trim() !== (guardados[t.key] ?? "").trim())
  )

  const setVal = (key: string, val: string) =>
    setOverrides((prev) => ({ ...prev, [key]: val }))

  const guardar = async () => {
    setSaving(true)
    setMsg(null)
    const clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(overrides)) {
      if (v.trim() !== "") clean[k] = v.trim()
    }
    try {
      await pedirApi(
        "/api/configuracion",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ terminologia: clean }),
        },
        "Error al guardar"
      )
      setGuardados(clean)
      setMsg("Guardado")
    } catch (err) {
      setMsg(mensajeDeError(err, "Error al guardar"))
    } finally {
      setSaving(false)
    }
  }

  if (errorCarga) {
    return <ErrorDeCarga que="el vocabulario" error={errorCarga} onReintentar={() => void cargar()} />
  }

  // Hasta tener lo guardado no hay formulario: guardar los campos vacíos borraría los términos del taller.
  if (!guardados) {
    return (
      <div className="flex max-w-lg items-center justify-center py-10" role="status">
        <AroCarga className="h-5 w-5 text-muted-foreground" />
        <span className="sr-only">Cargando el vocabulario…</span>
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-lg">
      <p className="text-sm text-muted-foreground">
        Dejá un campo vacío para usar el término por defecto.
      </p>
      {TERMINOS.map((term) => (
        <div key={term.key} className="space-y-1">
          <Label htmlFor={term.key} className="text-sm">
            {term.label}
          </Label>
          {term.help && (
            <p className="text-xs text-muted-foreground">{term.help}</p>
          )}
          <Input
            id={term.key}
            placeholder={resuelto[term.key] ?? term.default}
            value={overrides[term.key] ?? ""}
            onChange={(e) => setVal(term.key, e.target.value)}
          />
        </div>
      ))}
      <Button onClick={guardar} disabled={saving}>
        {saving ? "Guardando…" : "Guardar"}
      </Button>
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </div>
  )
}

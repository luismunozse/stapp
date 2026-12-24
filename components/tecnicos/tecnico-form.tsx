"use client"

import { useEffect, useState } from "react"
import useSWR from "swr"
import { AvisoNoCargo } from "@/components/ordenes/aviso-no-cargo"
import { leerApi } from "@/lib/pedir-api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FormActionBar } from "@/components/ui/form-action-bar"
import { MoverSucursal } from "@/components/usuarios/mover-sucursal"
import { Eye, EyeOff, Check } from "lucide-react"
import { cn } from "@/lib/utils"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

interface TecnicoFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tecnico?: {
    id: string
    nombre: string
    email: string
    porcentajeComision?: number
    porcentajeComisionRecepcion?: number | null
    costoHora?: number
    telefono?: string | null
    especialidades?: string[]
    fechaIngresoTecnico?: string | null
  } | null
  onSuccess: () => void
}

interface TipoDispositivo {
  codigo: string
  nombre: string
}

interface SucursalOpt {
  id: string
  nombre: string
  principal: boolean
}

export function TecnicoForm({ open, onOpenChange, tecnico, onSuccess }: TecnicoFormProps) {
  const te = useTextosEquipo()
  const [nombre, setNombre] = useState("")
  const [email, setEmail] = useState("")
  const [telefono, setTelefono] = useState("")
  const [password, setPassword] = useState("")
  const [porcentajeComision, setPorcentajeComision] = useState<string>("0")
  // Blank means "use the shop default" and is sent as null, never as 0.
  const [porcentajeRecepcion, setPorcentajeRecepcion] = useState<string>("")
  const [costoHora, setCostoHora] = useState<number | null>(0)
  const [costoHoraInvalido, setCostoHoraInvalido] = useState(false)
  const [especialidades, setEspecialidades] = useState<string[]>([])
  const [fechaIngreso, setFechaIngreso] = useState<string>("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [sucursalId, setSucursalId] = useState("")

  const { data: tipos = [], error: errorTipos, mutate: mutateTipos } = useSWR<TipoDispositivo[]>(
    open ? "/api/tipos-dispositivo" : null,
    leerApi,
    { revalidateOnFocus: false }
  )

  const { data: sucursalesResp, error: errorSucursales, mutate: mutateSucursales } = useSWR<{ data: SucursalOpt[] }>(
    open ? "/api/sucursales" : null,
    leerApi,
    { revalidateOnFocus: false }
  )
  const sucursales = sucursalesResp?.data ?? []

  // Default: la principal (o la primera) cuando aún no se eligió ninguna.
  useEffect(() => {
    if (!sucursalId && sucursales.length > 0) {
      const principal = sucursales.find((s) => s.principal) ?? sucursales[0]
      setSucursalId(principal.id)
    }
  }, [sucursales, sucursalId])

  const isEditing = !!tecnico

  useEffect(() => {
    if (!open) return
    if (tecnico) {
      setNombre(tecnico.nombre)
      setEmail(tecnico.email)
      setTelefono(tecnico.telefono ?? "")
      setPorcentajeComision(
        tecnico.porcentajeComision != null ? String(tecnico.porcentajeComision) : "0"
      )
      setPorcentajeRecepcion(
        tecnico.porcentajeComisionRecepcion != null ? String(tecnico.porcentajeComisionRecepcion) : ""
      )
      // Not loaded stays blank, so saving never overwrites the stored hourly cost with 0.
      setCostoHora(tecnico.costoHora ?? null)
      setCostoHoraInvalido(false)
      setEspecialidades(tecnico.especialidades ?? [])
      setFechaIngreso(tecnico.fechaIngresoTecnico ?? "")
    } else {
      resetForm()
    }
    setError("")
    setPassword("")
  }, [open, tecnico])

  const resetForm = () => {
    setNombre("")
    setEmail("")
    setTelefono("")
    setPassword("")
    setPorcentajeComision("0")
    setPorcentajeRecepcion("")
    setCostoHora(0)
    setCostoHoraInvalido(false)
    setEspecialidades([])
    setFechaIngreso("")
    setError("")
  }

  const toggleEspecialidad = (codigo: string) => {
    setEspecialidades((prev) =>
      prev.includes(codigo) ? prev.filter((e) => e !== codigo) : [...prev, codigo]
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setLoading(true)

    try {
      const url = isEditing ? `/api/tecnicos/${tecnico.id}` : "/api/tecnicos"
      const method = isEditing ? "PUT" : "POST"

      // A blank technician rate is invalid: only the reception rate treats blank as "shop default".
      const porcNum = porcentajeComision.trim() === "" ? NaN : Number(porcentajeComision)
      if (!Number.isFinite(porcNum) || porcNum < 0 || porcNum > 100) {
        throw new Error("Ingresá un porcentaje entre 0 y 100.")
      }

      const recepcionNum = porcentajeRecepcion.trim() === "" ? null : Number(porcentajeRecepcion)
      if (recepcionNum !== null && (!Number.isFinite(recepcionNum) || recepcionNum < 0 || recepcionNum > 100)) {
        throw new Error("El porcentaje de recepción debe estar entre 0 y 100")
      }

      // Blank on edit means "leave it as stored": the field is omitted from the body.
      if (costoHoraInvalido) {
        throw new Error("No entendemos el costo por hora. Escribilo así: 1.500 o 1.500,50.")
      }
      const costoHoraNum = costoHora ?? (isEditing ? undefined : 0)

      const body: Record<string, unknown> = {
        nombre,
        email,
        telefono: telefono.trim() || null,
        porcentajeComision: porcNum,
        porcentajeComisionRecepcion: recepcionNum,
        ...(costoHoraNum !== undefined ? { costoHora: costoHoraNum } : {}),
        especialidades,
        fechaIngresoTecnico: fechaIngreso || null,
      }
      if (password) body.password = password
      if (!isEditing && sucursalId) body.sucursalId = sucursalId

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Error al guardar")
      }

      onSuccess()
      onOpenChange(false)
      resetForm()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al guardar técnico")
    } finally {
      setLoading(false)
    }
  }

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) resetForm()
    onOpenChange(newOpen)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing ? "Editar técnico" : "Nuevo técnico"}</DialogTitle>
          <DialogDescription>
            {isEditing
              ? "Modificá los datos del técnico. Dejá la contraseña vacía para mantener la actual."
              : "Completá los datos para crear un nuevo técnico."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 px-4 py-3 rounded text-sm">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="nombre">Nombre *</Label>
              <Input
                id="nombre"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Nombre completo"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="telefono">Teléfono / WhatsApp</Label>
              <Input
                id="telefono"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="+54 9 11 ..."
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="email">Email *</Label>
            <Input
              id="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="correo@ejemplo.com"
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">
              Contraseña {isEditing && "(dejar vacío para mantener)"}
              {!isEditing && " *"}
            </Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required={!isEditing}
                className="pr-10"
              />
              <Button
                aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-0 top-0 h-full px-3 hover:bg-transparent"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <Eye className="h-4 w-4 text-muted-foreground" />
                )}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="porcentajeComision">% Comisión como técnico</Label>
              <Input
                id="porcentajeComision"
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={porcentajeComision}
                onChange={(e) => setPorcentajeComision(e.target.value)}
                placeholder="0"
              />
              <p className="text-xs text-muted-foreground">
                Sobre la base que elige el taller en Configuración › Comisiones (por defecto, la mano de obra: monto de la orden menos repuestos).
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="fechaIngreso">Fecha de ingreso</Label>
              <Input
                id="fechaIngreso"
                type="date"
                value={fechaIngreso}
                onChange={(e) => setFechaIngreso(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Fecha de alta laboral (opcional).
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="porcentajeComisionRecepcion">Comisión por recepción (%)</Label>
            <Input
              id="porcentajeComisionRecepcion"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={porcentajeRecepcion}
              onChange={(e) => setPorcentajeRecepcion(e.target.value)}
              placeholder="Por defecto del taller"
            />
            <p className="text-xs text-muted-foreground">
              Vacío: se usa el porcentaje por defecto del taller. Cada orden guarda el porcentaje vigente al recibir el equipo.
            </p>
          </div>

          {!isEditing && sucursales.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="sucursal">Sucursal</Label>
              <select
                id="sucursal"
                value={sucursalId}
                onChange={(e) => setSucursalId(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {sucursales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                El técnico solo verá las órdenes de su sucursal.
              </p>
            </div>
          )}

          {!!errorSucursales && !sucursalesResp && (
            <AvisoNoCargo que="las sucursales" onReintentar={() => void mutateSucursales()}>
              {isEditing ? null : "Reintentá antes de guardar para elegir en cuál trabaja."}
            </AvisoNoCargo>
          )}

          {isEditing && <MoverSucursal usuarioId={tecnico.id} sucursales={sucursales} />}

          <div className="space-y-2">
            <Label htmlFor="costoHora">Costo por hora</Label>
            <MoneyInput
              id="costoHora"
              value={costoHora}
              onValueChange={(monto, { invalido }) => {
                setCostoHora(monto)
                setCostoHoraInvalido(invalido)
              }}
            />
            <p className="text-xs text-muted-foreground">
              Costo interno por hora. Se usa para la mano de obra en rentabilidad.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Especialidades</Label>
            {errorTipos && tipos.length === 0 ? (
              <AvisoNoCargo que={`los tipos de ${te.equipo}`} onReintentar={() => void mutateTipos()} />
            ) : tipos.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sin tipos de {te.equipo} configurados.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {tipos.map((t) => {
                  const active = especialidades.includes(t.codigo)
                  return (
                    <button
                      type="button"
                      key={t.codigo}
                      onClick={() => toggleEspecialidad(t.codigo)}
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors",
                        active
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background hover:bg-muted border-input text-muted-foreground"
                      )}
                    >
                      {active && <Check className="h-3 w-3" />}
                      {t.nombre}
                    </button>
                  )
                })}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Se usan para priorizar asignaciones según el tipo de {te.equipo}.
            </p>
          </div>

          <FormActionBar inDialog className="pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={loading}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Guardando..." : isEditing ? "Guardar cambios" : "Crear técnico"}
            </Button>
          </FormActionBar>
        </form>
      </DialogContent>
    </Dialog>
  )
}

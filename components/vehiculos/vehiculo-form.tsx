"use client"

import { useState, type FormEvent } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FormActionBar } from "@/components/ui/form-action-bar"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ClienteSelector } from "@/components/cotizaciones/cliente-selector"
import { automotor } from "@/lib/rubros/packs/automotor"
import { normalizarPatente, type Vehiculo } from "@/lib/vehiculos/vehiculo"

const TIPOS = automotor.tipos.map((t) => ({ codigo: t.codigo, nombre: t.nombre }))
const MARCAS = automotor.tipos[0].config.marcas ?? []
const COMBUSTIBLES = ["Nafta", "Diésel", "GNC", "Híbrido", "Eléctrico"]
const SIN_DATO = "_sin_dato_"

export const nombreTipoVehiculo = (codigo: string | null) =>
  TIPOS.find((t) => t.codigo === codigo)?.nombre ?? codigo

interface Props {
  open: boolean
  vehiculo?: Vehiculo | null
  /** Cliente ya elegido al dar de alta desde su ficha. */
  clienteId?: string | null
  onClose: () => void
  onSuccess: (vehiculo: Vehiculo) => void
}

export function VehiculoForm(props: Props) {
  return (
    <Dialog open={props.open} onOpenChange={(abierto) => !abierto && props.onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.vehiculo ? "Editar vehículo" : "Nuevo vehículo"}</DialogTitle>
        </DialogHeader>
        {/* Se monta con cada apertura: arranca siempre con los datos actuales. */}
        <Campos {...props} />
      </DialogContent>
    </Dialog>
  )
}

function Campos({ vehiculo, clienteId: clienteInicial, onClose, onSuccess }: Props) {
  const [clienteId, setClienteId] = useState<string | null>(vehiculo?.clienteId ?? clienteInicial ?? null)
  const [v, setV] = useState({
    patente: vehiculo?.patente ?? "",
    tipo: vehiculo?.tipo ?? "AUTO",
    marca: vehiculo?.marca ?? "",
    modelo: vehiculo?.modelo ?? "",
    anio: vehiculo?.anio ?? "",
    kilometraje: vehiculo?.kilometraje?.toString() ?? "",
    combustible: vehiculo?.combustible ?? "",
    chasis: vehiculo?.chasis ?? "",
    notas: vehiculo?.notas ?? "",
  })
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const cambiar = (campo: keyof typeof v) => (valor: string) => setV((prev) => ({ ...prev, [campo]: valor }))

  const tipos = v.tipo && !TIPOS.some((t) => t.codigo === v.tipo) ? [...TIPOS, { codigo: v.tipo, nombre: v.tipo }] : TIPOS
  const combustibles = v.combustible && !COMBUSTIBLES.includes(v.combustible) ? [...COMBUSTIBLES, v.combustible] : COMBUSTIBLES

  const guardar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    // El alta de cliente vive adentro: su envío también burbujea hasta acá.
    if (e.target !== e.currentTarget) return
    if (!normalizarPatente(v.patente)) {
      setError("Revisá la patente: van de 5 a 10 letras y números")
      document.getElementById("vehiculo-patente")?.focus()
      return
    }
    setGuardando(true)
    setError(null)
    try {
      const res = await fetch(vehiculo ? `/api/vehiculos/${vehiculo.id}` : "/api/vehiculos", {
        method: vehiculo ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...v, kilometraje: v.kilometraje ? Number(v.kilometraje) : null, clienteId }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data) {
        setError(data?.error ?? "No se pudo guardar el vehículo")
        return
      }
      toast.success("Vehículo guardado")
      onSuccess(data)
    } catch {
      setError("No se pudo guardar el vehículo. Revisá la conexión.")
    } finally {
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={guardar} className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="vehiculo-patente">Patente *</Label>
          <Input
            id="vehiculo-patente"
            value={v.patente}
            onChange={(e) => cambiar("patente")(e.target.value.toUpperCase())}
            placeholder="AB123CD"
            maxLength={15}
            autoComplete="off"
            required
          />
        </div>
        <div>
          <Label htmlFor="vehiculo-tipo">Tipo</Label>
          <Select value={v.tipo} onValueChange={cambiar("tipo")}>
            <SelectTrigger id="vehiculo-tipo"><SelectValue /></SelectTrigger>
            <SelectContent>
              {tipos.map((t) => <SelectItem key={t.codigo} value={t.codigo}>{t.nombre}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor="vehiculo-marca">Marca</Label>
          <Input id="vehiculo-marca" list="vehiculo-marcas" value={v.marca} maxLength={100} onChange={(e) => cambiar("marca")(e.target.value)} placeholder="Ford" />
          <datalist id="vehiculo-marcas">{MARCAS.map((m) => <option key={m} value={m} />)}</datalist>
        </div>
        <div>
          <Label htmlFor="vehiculo-modelo">Modelo</Label>
          <Input id="vehiculo-modelo" value={v.modelo} maxLength={100} onChange={(e) => cambiar("modelo")(e.target.value)} placeholder="Fiesta" />
        </div>
        <div>
          <Label htmlFor="vehiculo-anio">Año</Label>
          <Input id="vehiculo-anio" value={v.anio} maxLength={10} inputMode="numeric" onChange={(e) => cambiar("anio")(e.target.value)} placeholder="2018" />
        </div>
        <div>
          <Label htmlFor="vehiculo-km">Kilometraje</Label>
          <Input id="vehiculo-km" value={v.kilometraje} inputMode="numeric" onChange={(e) => cambiar("kilometraje")(e.target.value.replace(/\D/g, "").slice(0, 7))} placeholder="84500" />
        </div>
        <div>
          <Label htmlFor="vehiculo-combustible">Combustible</Label>
          <Select value={v.combustible || SIN_DATO} onValueChange={(c) => cambiar("combustible")(c === SIN_DATO ? "" : c)}>
            <SelectTrigger id="vehiculo-combustible"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={SIN_DATO}>Sin especificar</SelectItem>
              {combustibles.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor="vehiculo-chasis">N° de chasis</Label>
          <Input id="vehiculo-chasis" value={v.chasis} maxLength={50} onChange={(e) => cambiar("chasis")(e.target.value.toUpperCase())} placeholder="Opcional" />
        </div>
      </div>

      <div>
        <ClienteSelector value={clienteId} onChange={(id) => setClienteId(id)} />
        <p className="mt-1 text-xs text-muted-foreground">Podés dejarlo sin cliente y asociarlo después.</p>
      </div>

      <div>
        <Label htmlFor="vehiculo-notas">Notas</Label>
        <Textarea id="vehiculo-notas" rows={2} maxLength={1000} value={v.notas} onChange={(e) => cambiar("notas")(e.target.value)} />
      </div>

      {error && <p role="alert" className="text-sm text-destructive-text">{error}</p>}

      <FormActionBar inDialog>
        <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
        <Button type="submit" disabled={guardando}>{guardando ? "Guardando..." : "Guardar"}</Button>
      </FormActionBar>
    </form>
  )
}

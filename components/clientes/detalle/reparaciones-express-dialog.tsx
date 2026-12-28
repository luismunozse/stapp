"use client"

import { useState, useMemo, useRef } from "react"
import useSWR from "swr"
import { AvisoNoCargo } from "@/components/ordenes/aviso-no-cargo"
import { leerApi } from "@/lib/pedir-api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { Label } from "@/components/ui/label"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Plus, Trash2, Wrench } from "lucide-react"
import { useCurrency, useTerminologia } from "@/contexts/currency-context"
import { ejemplosTextos } from "@/lib/rubros/ejemplos-textos"
import { ejemplosEquipo } from "@/lib/rubros/ejemplos-equipo"
import { toast } from "sonner"
import type { Cliente, TipoDispositivoConfig } from "@/types"
import { RevertirCargoDialog } from "./revertir-cargo-dialog"
import { AroCarga } from "@/components/ui/spinner"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { tipoUnico } from "@/lib/tipo-unico"
import { configDeTipo } from "@/lib/rubros/config-tipo"

interface OrdenCreada {
  id: string
  numeroOrden: number
  codigoOrden: string
  dispositivo: string
  precio: number
  movimientoId: string
}

interface LoteResponse {
  ordenes: OrdenCreada[]
  totalCargado: number
  saldoNuevo: number
}

interface Fila {
  key: string
  dispositivo: string
  tipoDispositivo: string
  marca: string
  imei: string
  trabajoRealizado: string
  /** null = vacío o algo que no es un monto. */
  precio: number | null
  diasGarantia: string
}

function filaVacia(key: string): Fila {
  return {
    key, dispositivo: "", tipoDispositivo: "", marca: "", imei: "",
    trabajoRealizado: "", precio: null, diasGarantia: "0",
  }
}

// Fresh key on every reset (mirrors the "add row" key at line ~297): reusing
// the literal "f0" key would leave the surviving row's key unchanged, so
// React would update its <Select> in place instead of remounting it — the
// same "set from outside while closed" trigger as the documented Radix
// gotcha, just reached through a reset instead of an effect.
function filaVaciaFresca(): Fila {
  return filaVacia(`f0-${Date.now()}`)
}

interface ReparacionesExpressDialogProps {
  cliente: Cliente
  // Live balance from the parent's own cuenta-corriente fetch (ccData.saldo),
  // not cliente.saldoCuenta: a deposit/reversal done elsewhere on this page
  // only revalidates that cuenta-corriente key, so cliente.saldoCuenta can be
  // stale while this number stays correct. This is the number the user reads
  // before confirming a charge with no undo but the reversal flow.
  // null: that fetch failed, so no balance is announced.
  saldoActual: number | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: () => void
}

export function ReparacionesExpressDialog({
  cliente, saldoActual, open, onOpenChange, onDone,
}: ReparacionesExpressDialogProps) {
  const { formatPrice, rubro } = useCurrency()
  const te = useTextosEquipo()
  const term = useTerminologia()
  const [filas, setFilas] = useState<Fila[]>([filaVacia("f0")])
  const [loading, setLoading] = useState(false)
  // Success state: the batch just landed. Keeping it on screen is what makes
  // "Revertir lote" reachable exactly when the mistake is still in sight.
  const [creadas, setCreadas] = useState<OrdenCreada[]>([])
  // Authoritative post-charge balance from the API response, not recomputed
  // client-side: the RPC is the single source of truth for saldo_cuenta.
  const [saldoTrasLote, setSaldoTrasLote] = useState<number | null>(null)
  const [revertirOpen, setRevertirOpen] = useState(false)
  // Tied to PAYLOAD identity, not to the dialog's lifecycle: minted lazily on
  // the first submit of a given set of filas and reused on a retry of that
  // exact batch, so a lost-response retry replays server-side instead of
  // double-charging. Any edit to filas after an attempt (actualizar, add
  // row, remove row) clears it: the server (migration 349) replays only when
  // the cliente and the charge-defining fields match, and rejects a reused
  // key with a different batch with a 409, so a key that survived an edit
  // would turn a legitimate resubmit into an error. Deliberately
  // NOT cleared on Cancelar/ESC/overlay-close: that would let an unedited
  // retry after a dropped response mint a fresh key, miss the barrier, and
  // create a real duplicate charge instead.
  const idempotencyKeyRef = useRef<string | null>(null)
  const { data: tipos, error: errorTipos, mutate: mutateTipos } = useSWR<Array<{ codigo: string; nombre: string; config?: TipoDispositivoConfig | null }>>(
    open ? "/api/tipos-dispositivo" : null,
    leerApi,
    { revalidateOnFocus: false }
  )

  // A shop with a single type has nothing to choose. Derived instead of written
  // into the row, so it cannot trip the Radix gotcha noted at the Select below
  // nor touch the idempotency key.
  const unico = tipoUnico(tipos)
  const tipoDe = (fila: Fila) => fila.tipoDispositivo || unico?.codigo || ""

  const total = useMemo(
    () => filas.reduce((sum, f) => sum + (f.precio ?? 0), 0),
    [filas]
  )

  function actualizar<C extends keyof Fila>(key: string, campo: C, valor: Fila[C]) {
    // The batch just changed: a stale key here would let a resubmit replay
    // as attempt #1's response instead of actually charging the new data.
    idempotencyKeyRef.current = null
    setFilas((prev) => prev.map((f) => (f.key === key ? { ...f, [campo]: valor } : f)))
  }

  function agregarFila() {
    idempotencyKeyRef.current = null
    setFilas((prev) => [...prev, filaVacia(`f${prev.length}-${Date.now()}`)])
  }

  function quitarFila(key: string) {
    idempotencyKeyRef.current = null
    setFilas((prev) => prev.filter((f) => f.key !== key))
  }

  async function handleGuardar() {
    const reparaciones = filas.map((f) => ({
      dispositivo: f.dispositivo.trim(),
      tipoDispositivo: tipoDe(f),
      marca: f.marca.trim() || undefined,
      imei: f.imei.trim() || undefined,
      trabajoRealizado: f.trabajoRealizado.trim(),
      precio: f.precio ?? 0,
      diasGarantia: parseInt(f.diasGarantia, 10) || 0,
    }))

    const filaIncompletaIndex = reparaciones.findIndex(
      (r) => !r.dispositivo || !r.tipoDispositivo || !r.trabajoRealizado || r.precio <= 0
    )
    if (filaIncompletaIndex !== -1) {
      const r = reparaciones[filaIncompletaIndex]
      const faltantes: string[] = []
      if (!r.dispositivo) faltantes.push(te.equipo)
      if (!r.tipoDispositivo) faltantes.push("tipo")
      if (!r.trabajoRealizado) faltantes.push("trabajo realizado")
      if (r.precio <= 0) faltantes.push("precio")
      toast.error(`Fila ${filaIncompletaIndex + 1}: falta ${faltantes.join(", ")}`)
      return
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID()
    }

    setLoading(true)
    try {
      const res = await fetch("/api/reparaciones-express", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clienteId: cliente.id,
          reparaciones,
          idempotencyKey: idempotencyKeyRef.current,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Error al cargar las reparaciones")
      const result = json as LoteResponse
      toast.success(
        `${result.ordenes.length} ${result.ordenes.length === 1 ? "reparación cargada" : "reparaciones cargadas"} · ${formatPrice(result.totalCargado)}`
      )
      setFilas([filaVaciaFresca()])
      setCreadas(result.ordenes)
      setSaldoTrasLote(result.saldoNuevo)
      // Batch landed: the next submit (a brand-new batch) needs its own key.
      idempotencyKeyRef.current = null
      onDone()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al cargar las reparaciones")
    } finally {
      setLoading(false)
    }
  }

  function cerrar() {
    setCreadas([])
    setSaldoTrasLote(null)
    setFilas([filaVaciaFresca()])
    idempotencyKeyRef.current = null
    onOpenChange(false)
  }

  if (creadas.length > 0) {
    return (
      <>
        <Dialog open={open} onOpenChange={(v) => !v && cerrar()}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reparaciones cargadas</DialogTitle>
              <DialogDescription>
                Quedaron en la cuenta corriente de {cliente.nombre}.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-1 text-sm max-h-[40vh] overflow-y-auto">
              {creadas.map((o) => (
                <div key={o.id} className="flex items-center justify-between rounded-lg bg-muted/50 p-2">
                  <a
                    href={`/ordenes/${o.id}`}
                    className="underline underline-offset-2"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {o.codigoOrden} · {o.dispositivo}
                  </a>
                  <span>{formatPrice(o.precio)}</span>
                </div>
              ))}
            </div>

            <DialogFooter>
              <Button variant="destructive" onClick={() => setRevertirOpen(true)}>
                Revertir lote
              </Button>
              <Button onClick={cerrar}>Listo</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <RevertirCargoDialog
          clienteId={cliente.id}
          movimientos={creadas.map((o) => ({ id: o.movimientoId, monto: o.precio }))}
          saldoActual={saldoTrasLote ?? saldoActual}
          open={revertirOpen}
          onOpenChange={setRevertirOpen}
          onDone={() => { onDone(); cerrar() }}
        />
      </>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Cargar reparaciones</DialogTitle>
          <DialogDescription>
            Se cargan como deuda en la cuenta corriente de {cliente.nombre}. No se cobra nada ahora.
          </DialogDescription>
        </DialogHeader>

        {!!errorTipos && !tipos && (
          <AvisoNoCargo que={`los tipos de ${te.equipo}`} onReintentar={() => void mutateTipos()} />
        )}

        <div className="space-y-3 max-h-[50vh] overflow-y-auto">
          {filas.map((fila) => (
            <div key={fila.key} className="grid grid-cols-6 sm:grid-cols-12 gap-2 items-end border-b pb-3">
              <div className="col-span-6 sm:col-span-3 space-y-1">
                <Label htmlFor={`${fila.key}-equipo`} className="text-xs">{te.Equipo}</Label>
                <Input
                  id={`${fila.key}-equipo`}
                  value={fila.dispositivo}
                  onChange={(e) => actualizar(fila.key, "dispositivo", e.target.value)}
                  placeholder={ejemplosEquipo(tipoDe(fila), rubro).modelo}
                  disabled={loading}
                />
              </div>
              <div className="col-span-6 sm:col-span-2 space-y-1">
                <Label htmlFor={`${fila.key}-tipo`} className="text-xs">Tipo</Label>
                {/* Radix Select set only by user interaction: setting it from
                    outside while the dropdown is closed wipes the value. */}
                <Select
                  value={tipoDe(fila)}
                  onValueChange={(v) => {
                    if (v) actualizar(fila.key, "tipoDispositivo", v)
                  }}
                  disabled={loading}
                >
                  <SelectTrigger id={`${fila.key}-tipo`}><SelectValue placeholder="Tipo" /></SelectTrigger>
                  <SelectContent>
                    {(tipos || []).map((t) => (
                      <SelectItem key={t.codigo} value={t.codigo}>{t.nombre}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="col-span-6 sm:col-span-3 space-y-1">
                <Label htmlFor={`${fila.key}-trabajo`} className="text-xs">Trabajo realizado</Label>
                <Input
                  id={`${fila.key}-trabajo`}
                  value={fila.trabajoRealizado}
                  onChange={(e) => actualizar(fila.key, "trabajoRealizado", e.target.value)}
                  placeholder={ejemplosTextos(rubro).trabajo}
                  disabled={loading}
                />
              </div>
              <div className="col-span-3 sm:col-span-2 space-y-1">
                <Label htmlFor={`${fila.key}-precio`} className="text-xs">Precio</Label>
                <MoneyInput
                  id={`${fila.key}-precio`}
                  value={fila.precio}
                  onValueChange={(precio) => actualizar(fila.key, "precio", precio)}
                  disabled={loading}
                />
              </div>
              <div className="col-span-2 sm:col-span-1 space-y-1">
                <Label htmlFor={`${fila.key}-garantia`} className="text-xs">
                  <span className="sm:hidden">Garantía (días)</span>
                  <span className="hidden sm:inline">Gar.</span>
                </Label>
                <Input
                  id={`${fila.key}-garantia`}
                  aria-label="Días de garantía"
                  inputMode="numeric"
                  value={fila.diasGarantia}
                  onChange={(e) => actualizar(fila.key, "diasGarantia", e.target.value)}
                  disabled={loading}
                />
              </div>
              <div className="col-span-1 flex justify-end">
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={loading || filas.length === 1}
                  aria-label="Quitar reparación"
                  onClick={() => quitarFila(fila.key)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <div className="col-span-3 sm:col-span-6 space-y-1">
                <Label htmlFor={`${fila.key}-marca`} className="text-xs">Marca</Label>
                <Input
                  id={`${fila.key}-marca`}
                  value={fila.marca}
                  onChange={(e) => actualizar(fila.key, "marca", e.target.value)}
                  placeholder={ejemplosEquipo(tipoDe(fila), rubro).marca}
                  disabled={loading}
                />
              </div>
              <div className="col-span-3 sm:col-span-6 space-y-1">
                <Label htmlFor={`${fila.key}-serie`} className="text-xs">{configDeTipo(tipoDe(fila), tipos ?? []).campos?.imei?.label || term("serie")}</Label>
                <Input
                  id={`${fila.key}-serie`}
                  value={fila.imei}
                  onChange={(e) => actualizar(fila.key, "imei", e.target.value)}
                  disabled={loading}
                />
              </div>
            </div>
          ))}

          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={agregarFila}
          >
            <Plus className="h-4 w-4" /> Agregar reparación
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-muted/50 p-3 text-sm">
          <span>Total a cargar: <strong>{formatPrice(total)}</strong></span>
          {saldoActual !== null && (
            <span className="text-muted-foreground">
              Saldo del cliente: {formatPrice(saldoActual)} → {formatPrice(saldoActual - total)}
            </span>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            Cancelar
          </Button>
          <Button onClick={handleGuardar} disabled={loading || total <= 0}>
            {loading ? <AroCarga className="h-4 w-4" /> : <Wrench className="h-4 w-4" />}
            Cargar a cuenta corriente
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

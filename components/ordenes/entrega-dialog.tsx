"use client"

import { useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { SignaturePad } from "@/components/firma/signature-pad"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { PackageCheck, PackageX, AlertTriangle, Shield, HandCoins } from "lucide-react"
import { avisoParaLeer } from "@/components/shared/aviso-para-leer"
import { ALCANCE_GARANTIA_LABELS, esAlcanceGarantia } from "@/lib/garantias/condiciones"
import { esAlcanceCubierto, exclusionesConocidas, type AlcanceCubierto, type ExclusionGarantia } from "@/lib/garantias/cobertura"
import { CoberturaCampos } from "@/components/garantias/cobertura-campos"
import { useCurrency } from "@/contexts/currency-context"
import { useModal } from "@/contexts/modal-context"
import { precioVentaRepuesto } from "@/lib/db-utils"
import {
  defaultMotivoSinCobro,
  MOTIVOS_SIN_COBRO,
  MOTIVO_SIN_COBRO_LABELS,
  type MotivoSinCobro,
} from "@/lib/seguimiento-state"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { cuantos } from "@/lib/ordenes/cuantos"

// Hints propios de este diálogo; los labels vienen del mapa compartido para
// no divergir del texto usado en el timeline de eventos y el detalle de orden.
const MOTIVO_HINTS: Record<MotivoSinCobro, string> = {
  NO_REPARABLE: "No se pudo reparar.",
  CORTESIA: "Reparado pero decidimos no cobrar.",
  GARANTIA: "Reingreso bajo garantía, sin cargo.",
  CLIENTE_DESISTIO: "Cliente aprobó y luego se arrepintió.",
  OTRO: "",
}

const MOTIVO_OPTIONS: Array<{ value: MotivoSinCobro; label: string; hint: string }> =
  MOTIVOS_SIN_COBRO.map((value) => ({
    value,
    label: MOTIVO_SIN_COBRO_LABELS[value],
    hint: MOTIVO_HINTS[value],
  }))

interface EntregaDialogProps {
  open: boolean
  onClose: () => void
  /** Recibe el saldo que quedó pendiente para que el llamador encadene el
   *  cobro. Es el valor calculado por el servidor sobre el costo_final recién
   *  confirmado, no una cuenta hecha en el cliente. */
  onSuccess: (pendienteCobro?: number) => void
  orden: {
    id: string
    numeroOrden: number
    codigoOrden?: string
    dispositivo: string
    estado?: string
    cliente: {
      nombre: string
      telefono: string
    }
    estadoCobro?: string
    pendienteCobro?: number
    costoFinal?: number | null
    repuestos?: RepuestoEntrega[]
  }
  encargadoNombre: string
  esRetiro?: boolean
  sinCobro?: boolean
  garantiaDiasDefault?: number
  /** Exclusiones marcadas por defecto (configuración de garantías de la org, 444). */
  garantiaExclusionesDefault?: readonly string[] | null
  /** Condiciones de garantía del presupuesto del que nació la orden. Si
   *  existen, mandan sobre el valor por defecto de la org. */
  garantiaPresupuesto?: {
    dias: number | null
    alcance: string | null
  } | null
}

interface RepuestoEntrega {
  id: string
  nombre?: string
  cantidad: number
  /** COSTO unitario: lo que pagó el taller. El servidor lo devuelve en NULL a
   *  los roles sin acceso a inventario. */
  precioUnitario: number | null
  /** Precio de VENTA unitario: lo que se le cobra al cliente.
   *  NULL en repuestos cargados antes de la migración 286. */
  precioVentaUnitario?: number | null
  inventario?: { nombre: string } | null
}

export function EntregaDialog({
  open,
  onClose,
  onSuccess,
  orden,
  encargadoNombre,
  esRetiro = false,
  sinCobro = false,
  garantiaDiasDefault = 30,
  garantiaExclusionesDefault = null,
  garantiaPresupuesto = null,
}: EntregaDialogProps) {
  const alcanceRaw = garantiaPresupuesto?.alcance
  const alcancePresupuesto = esAlcanceGarantia(alcanceRaw) ? alcanceRaw : null
  const diasPresupuesto =
    garantiaPresupuesto?.dias && garantiaPresupuesto.dias > 0 ? garantiaPresupuesto.dias : null
  const diasGarantiaInicial = String(diasPresupuesto ?? garantiaDiasDefault)
  // Un presupuesto que dijo "sin garantía" arranca con el checkbox destildado.
  const conGarantiaInicial = !esRetiro && !sinCobro && alcancePresupuesto !== "NINGUNA"
  const alcanceInicial: AlcanceCubierto | null = esAlcanceCubierto(alcancePresupuesto) ? alcancePresupuesto : null
  // Clave estable: el padre puede pasar un arreglo nuevo en cada render.
  const exclusionesInicialesClave = exclusionesConocidas(garantiaExclusionesDefault).join(",")
  const { formatPrice } = useCurrency()
  const { confirm } = useModal()
  const te = useTextosEquipo()
  const [loading, setLoading] = useState(false)
  const [firmaCliente, setFirmaCliente] = useState<string | null>(null)
  const [firmaClienteMime, setFirmaClienteMime] = useState<string | null>(null)
  const [firmaEncargado, setFirmaEncargado] = useState<string | null>(null)
  const [firmaEncargadoMime, setFirmaEncargadoMime] = useState<string | null>(null)
  const [notasEntrega, setNotasEntrega] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [conGarantia, setConGarantia] = useState(conGarantiaInicial)
  const [diasGarantia, setDiasGarantia] = useState(diasGarantiaInicial)
  const [notasGarantia, setNotasGarantia] = useState("")
  const [alcanceGarantia, setAlcanceGarantia] = useState<AlcanceCubierto | null>(alcanceInicial)
  const [exclusionesGarantia, setExclusionesGarantia] = useState<ExclusionGarantia[]>(() =>
    exclusionesConocidas(garantiaExclusionesDefault)
  )
  const [motivoSinCobro, setMotivoSinCobro] = useState<MotivoSinCobro>(
    () => defaultMotivoSinCobro(orden.estado)
  )
  // Confirmación del total al entregar. Arranca en "ya incluye los repuestos"
  // porque es como se venía trabajando: el costo final se tipeaba a mano
  // contemplándolos. Así, quien no toque nada obtiene el comportamiento previo.
  // null = vacío, o algo que no es un monto (`totalInvalido`).
  const [total, setTotal] = useState<number | null>(null)
  const [totalInvalido, setTotalInvalido] = useState(false)
  const [incluyeRepuestos, setIncluyeRepuestos] = useState(true)

  useEffect(() => {
    if (open && sinCobro) {
      setMotivoSinCobro(defaultMotivoSinCobro(orden.estado))
    }
  }, [open, sinCobro, orden.estado])

  // Un retiro sin reparación con saldo: el precio de la orden es el de un trabajo que no se hizo.
  // Proponerlo terminaba en una deuda del cliente que nadie quiso cargar, así que se pregunta.
  const pedirTotal = esRetiro && !!orden.costoFinal && (orden.pendienteCobro ?? 0) > 0
  const totalInicial = pedirTotal ? null : orden.costoFinal || null

  useEffect(() => {
    if (open) {
      setTotal(totalInicial)
      setTotalInvalido(false)
      setIncluyeRepuestos(true)
    }
  }, [open, totalInicial])

  // Las condiciones pueden llegar después del primer render (la orden se
  // recarga): al abrir se toman las vigentes.
  useEffect(() => {
    if (open) {
      setConGarantia(conGarantiaInicial)
      setDiasGarantia(diasGarantiaInicial)
      setAlcanceGarantia(alcanceInicial)
      setExclusionesGarantia(exclusionesConocidas(exclusionesInicialesClave ? exclusionesInicialesClave.split(",") : []))
    }
  }, [open, conGarantiaInicial, diasGarantiaInicial, alcanceInicial, exclusionesInicialesClave])

  const tienePendiente = !esRetiro && !sinCobro && orden.estadoCobro && orden.estadoCobro !== "COBRADO" && (orden.pendienteCobro || 0) > 0

  const repuestos = orden.repuestos || []
  // Precio de VENTA, con fallback al costo en las filas anteriores a la
  // migración 286. A un rol sin acceso a inventario el servidor le oculta el
  // costo, así que en esas filas viejas no queda ningún precio utilizable y
  // `precioVentaRepuesto` devuelve null.
  //
  // Ahí el total de repuestos es incalculable en el cliente. El servidor sí lo
  // calcula (entregar/route.ts relee los precios de la base), o sea que sumar
  // esas filas como $0 haría que el operador confirme un monto y al cliente se
  // le cobre otro más alto. Cuando falta un sumando no se publica el total.
  const preciosDeVenta = repuestos.map((r) => precioVentaRepuesto(r))
  const totalRepuestosCompleto = preciosDeVenta.every((p) => p !== null)
  const totalRepuestos = repuestos.reduce(
    (sum, r, i) => sum + r.cantidad * (preciosDeVenta[i] ?? 0),
    0
  )
  const mostrarCobro = !sinCobro
  const totalIngresado = total ?? 0
  const totalACobrarFinal = incluyeRepuestos ? totalIngresado : totalIngresado + totalRepuestos
  // Con el checkbox tildado el servidor toma el total tal cual se tipeó, así
  // que ese número siempre es fiel. Destildado depende de los repuestos.
  const puedeMostrarTotal = incluyeRepuestos || totalRepuestosCompleto

  const handleFirmaClienteChange = (data: string | null, mime: string | null) => {
    setFirmaCliente(data)
    setFirmaClienteMime(mime)
    setError(null)
  }

  const handleFirmaEncargadoChange = (data: string | null, mime: string | null) => {
    setFirmaEncargado(data)
    setFirmaEncargadoMime(mime)
    setError(null)
  }

  const handleConfirmar = async () => {
    if (mostrarCobro && totalInvalido) {
      setError("No entendemos el total a cobrar. Escribilo así: 15.000 o 15.000,50.")
      return
    }
    if (mostrarCobro && pedirTotal && total === null) {
      setError("Escribí cuánto le cobrás por la revisión. Poné 0 si no le cobrás nada.")
      return
    }
    setLoading(true)
    setError(null)

    try {
      const res = await fetch(`/api/ordenes/${orden.id}/entregar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firmaClienteEntrega: firmaCliente || null,
          firmaClienteMime: firmaClienteMime || null,
          firmaEncargadoEntrega: firmaEncargado || null,
          firmaEncargadoMime: firmaEncargadoMime || null,
          notasEntrega: notasEntrega || null,
          sinCobro: sinCobro || undefined,
          motivoSinCobro: sinCobro ? motivoSinCobro : undefined,
          // Solo se manda si el operador confirmó un total: si lo deja vacío,
          // el servidor no toca costo_final y la orden conserva el que tenía.
          ...(mostrarCobro && total !== null
            ? { totalACobrar: totalIngresado, incluyeRepuestos }
            : {}),
          ...(conGarantia && !esRetiro && !sinCobro ? {
            diasGarantia: Math.max(1, parseInt(diasGarantia, 10) || 30),
            notasGarantia: notasGarantia || null,
            alcanceGarantia,
            exclusionesGarantia,
          } : {}),
        }),
      })

      const data = await res.json().catch(() => ({}))

      if (!res.ok) {
        setError(data.error || "Error al registrar entrega")
        return
      }

      // La entrega pudo completarse con el descuento de stock fallado: el
      // servidor lo devuelve como `warning` en vez de fallar la operacion.
      // Mostrarlo es lo unico que evita que el desajuste pase inadvertido.
      // Igual con la garantía: la entrega quedó hecha pero la garantía no.
      avisoParaLeer(...[data.warning, data.garantiaWarning].filter(Boolean))

      onSuccess(typeof data.pendienteCobro === "number" ? data.pendienteCobro : undefined)
      onClose()
    } catch (err) {
      console.error("Error:", err)
      setError("Error al registrar entrega")
    } finally {
      setLoading(false)
    }
  }

  const hayFirma = !!firmaCliente || !!firmaEncargado
  const hayDatos =
    hayFirma ||
    !!notasEntrega.trim() ||
    !!notasGarantia.trim() ||
    diasGarantia !== diasGarantiaInicial ||
    (mostrarCobro && (totalInvalido || total !== totalInicial))

  const handleClose = async () => {
    if (!loading) {
      if (hayDatos) {
        const cerrar = await confirm({
          title: "Cerrar sin entregar",
          description: hayFirma
            ? "La orden queda sin entregar y se pierden la firma y los datos que cargaste."
            : "La orden queda sin entregar y se pierden los datos que cargaste.",
          confirmText: "Cerrar igual",
          cancelText: "Seguir con la entrega",
          variant: "warning",
        })
        if (!cerrar) return
      }
      setFirmaCliente(null)
      setFirmaClienteMime(null)
      setFirmaEncargado(null)
      setFirmaEncargadoMime(null)
      setNotasEntrega("")
      setError(null)
      setConGarantia(conGarantiaInicial)
      setDiasGarantia(diasGarantiaInicial)
      setNotasGarantia("")
      onClose()
    }
  }

  const codigoDisplay = orden.codigoOrden || `#${orden.numeroOrden}`

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {sinCobro ? <HandCoins className="h-5 w-5" /> : esRetiro ? <PackageX className="h-5 w-5" /> : <PackageCheck className="h-5 w-5" />}
            {sinCobro ? "Entrega sin cobro" : esRetiro ? `Retiro de ${te.equipo} sin reparación` : `Entrega de ${te.equipo}`}
          </DialogTitle>
          <DialogDescription>
            Orden {codigoDisplay} - {orden.dispositivo}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Banner informativo de entrega sin cobro */}
          {sinCobro && (
            <>
              <div className="flex items-start gap-2 p-3 rounded-lg bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 text-sm">
                <HandCoins className="h-4 w-4 text-success-text mt-0.5 shrink-0" />
                <div>
                  <p className="font-medium text-green-800 dark:text-green-300">
                    Entrega sin cobro
                  </p>
                  <p className="text-success-text text-xs mt-0.5">
                    La entrega es sin cargo para el cliente. No se generará cobro por esta reparación.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="motivo-sin-cobro" className="text-sm font-medium">
                  Motivo de la entrega sin cobro
                </Label>
                <select
                  id="motivo-sin-cobro"
                  value={motivoSinCobro}
                  onChange={(e) => setMotivoSinCobro(e.target.value as MotivoSinCobro)}
                  disabled={loading}
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                >
                  {MOTIVO_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {(() => {
                  const hint = MOTIVO_OPTIONS.find((m) => m.value === motivoSinCobro)?.hint
                  return hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null
                })()}
              </div>
            </>
          )}

          {/* Banner informativo de retiro sin reparación */}
          {esRetiro && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-sm">
              <AlertTriangle className="h-4 w-4 text-warning-text mt-0.5 shrink-0" />
              <div>
                <p className="font-medium text-amber-800 dark:text-amber-300">
                  Retiro sin reparación
                </p>
                <p className="text-warning-text text-xs mt-0.5">
                  El cliente retira {te.el} sin reparar. Al firmar, confirma que {te.g("lo", "la")} recibe en el estado en que se encuentra y exime al taller de responsabilidad.
                </p>
              </div>
            </div>
          )}

          {/* Cobro pendiente (solo entregas normales). Antes este cartel mandaba
              al operador a buscar el cobro en otra pantalla; ahora anticipa que
              la pantalla de cobro se abre sola al confirmar. */}
          {tienePendiente && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-sm">
              <HandCoins className="h-4 w-4 text-warning-text mt-0.5 shrink-0" />
              <div>
                <p className="font-medium text-amber-800 dark:text-amber-300">
                  Queda un saldo de {formatPrice(orden.pendienteCobro || 0)}
                </p>
                <p className="text-warning-text text-xs mt-0.5">
                  Al confirmar se abre la pantalla de cobro. Si el cliente no paga
                  ahora, cerrala y el saldo queda en su cuenta corriente.
                </p>
              </div>
            </div>
          )}

          <div className="bg-muted/50 p-3 rounded-lg text-sm">
            <p><strong>Cliente:</strong> {orden.cliente.nombre}</p>
            {orden.cliente.telefono && <p><strong>Teléfono:</strong> {orden.cliente.telefono}</p>}
          </div>

          {mostrarCobro && (
            <div className="rounded-lg border p-3 space-y-3">
              {repuestos.length > 0 && (
                <div>
                  <Label className="text-sm font-medium">Repuestos utilizados</Label>
                  <ul className="mt-2 space-y-1">
                    {repuestos.map((r, i) => {
                      const precio = preciosDeVenta[i]
                      return (
                        <li key={r.id} className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="min-w-0 truncate text-muted-foreground">
                            {r.inventario?.nombre || r.nombre}
                            <span className="ml-1 text-xs">
                              {r.cantidad} × {precio === null ? "Sin precio" : formatPrice(precio)}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {precio === null ? "Sin precio" : formatPrice(r.cantidad * precio)}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                  {totalRepuestosCompleto ? (
                    <div className="mt-2 flex justify-between border-t pt-2 text-sm font-medium">
                      <span>Total repuestos</span>
                      <span className="tabular-nums">{formatPrice(totalRepuestos)}</span>
                    </div>
                  ) : (
                    <p className="mt-2 border-t pt-2 text-xs text-warning-text">
                      No se puede calcular el total de repuestos: hay ítems sin precio de venta cargado.
                    </p>
                  )}
                </div>
              )}

              <div>
                <Label htmlFor="total-cobrar" className="text-sm font-medium">
                  Total a cobrar
                </Label>
                <MoneyInput
                  id="total-cobrar"
                  className="mt-1"
                  value={total}
                  onValueChange={(monto, { invalido }) => {
                    setTotal(monto)
                    setTotalInvalido(invalido)
                    setError(null)
                  }}
                />
                {pedirTotal && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    La orden tenía un precio de {formatPrice(orden.costoFinal || 0)} por la reparación. Escribí lo que
                    le cobrás por la revisión, o 0 si no le cobrás nada.
                  </p>
                )}
              </div>

              {repuestos.length > 0 && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4"
                    checked={incluyeRepuestos}
                    onChange={(e) => setIncluyeRepuestos(e.target.checked)}
                  />
                  <span>
                    El total que ingresé <strong>ya incluye</strong> los repuestos
                    <span className="block text-xs text-muted-foreground">
                      Destildá esta opción si el monto es solo la mano de obra.
                    </span>
                  </span>
                </label>
              )}

              {total !== null && (
                puedeMostrarTotal ? (
                  <div className="flex items-baseline justify-between rounded-md bg-muted/60 px-3 py-2 text-sm">
                    <span className="font-medium">Se cobrará</span>
                    <span className="font-semibold tabular-nums">
                      {formatPrice(totalACobrarFinal)}
                      {!incluyeRepuestos && repuestos.length > 0 && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          ({formatPrice(totalIngresado)} + {formatPrice(totalRepuestos)})
                        </span>
                      )}
                    </span>
                  </div>
                ) : (
                  <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-950/30 dark:text-amber-400">
                    No se puede calcular el total acá: hay repuestos sin precio de venta cargado.
                    Al confirmar, el sistema le suma los repuestos al monto ingresado y el importe
                    final va a ser mayor. Tildá la opción de arriba si el total que ingresaste ya
                    los incluye.
                  </p>
                )
              )}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium mb-2 block">
                Firma del cliente (opcional)
              </Label>
              <SignaturePad
                onSignatureChange={handleFirmaClienteChange}
                disabled={loading}
              />
            </div>

            <div>
              <Label className="text-sm font-medium mb-2 block">
                Firma del encargado: {encargadoNombre} (opcional)
              </Label>
              <SignaturePad
                onSignatureChange={handleFirmaEncargadoChange}
                disabled={loading}
              />
            </div>
          </div>

          {/* Garantía (solo para entregas normales, no retiros ni sin cobro) */}
          {!esRetiro && !sinCobro && (
            <div className="space-y-3 p-3 rounded-lg border">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={conGarantia}
                  onChange={(e) => setConGarantia(e.target.checked)}
                  disabled={loading}
                  className="rounded"
                />
                <span className="flex items-center gap-2 font-medium text-sm">
                  <Shield className="h-4 w-4" />
                  Incluir garantía
                </span>
              </label>
              {alcancePresupuesto === "NINGUNA" && !conGarantia && (
                <p className="pl-6 text-xs text-muted-foreground">
                  El presupuesto no incluía garantía.
                </p>
              )}
              {conGarantia && (
                <div className="space-y-2 pl-6">
                  <div>
                    <Label htmlFor="dias-garantia" className="text-sm">Días de garantía</Label>
                    <Input
                      id="dias-garantia"
                      type="number"
                      min="1"
                      value={diasGarantia}
                      onChange={(e) => setDiasGarantia(e.target.value)}
                      disabled={loading}
                      className="mt-1 w-32"
                    />
                    {alcancePresupuesto && alcancePresupuesto !== "NINGUNA" && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Del presupuesto: {diasPresupuesto ? `${cuantos(diasPresupuesto, "día", "días")} · ` : ""}
                        {ALCANCE_GARANTIA_LABELS[alcancePresupuesto].toLowerCase()}.
                      </p>
                    )}
                  </div>
                  <CoberturaCampos
                    idBase="entrega-garantia"
                    alcance={alcanceGarantia}
                    exclusiones={exclusionesGarantia}
                    onAlcance={setAlcanceGarantia}
                    onExclusiones={setExclusionesGarantia}
                    disabled={loading}
                  />
                  <div>
                    <Label htmlFor="notas-garantia" className="text-sm">Condiciones (opcional)</Label>
                    <Textarea
                      id="notas-garantia"
                      value={notasGarantia}
                      onChange={(e) => setNotasGarantia(e.target.value)}
                      placeholder="Otras condiciones de la garantía..."
                      rows={2}
                      disabled={loading}
                      className="mt-1"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <Label htmlFor="notas-entrega">Notas de entrega (opcional)</Label>
            <Textarea
              id="notas-entrega"
              value={notasEntrega}
              onChange={(e) => setNotasEntrega(e.target.value)}
              placeholder="Observaciones sobre la entrega..."
              rows={2}
              disabled={loading}
              className="mt-1"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive-text">{error}</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              onClick={handleClose}
              disabled={loading}
            >
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmar}
              loading={loading}
            >
              {sinCobro ? <HandCoins className="mr-2 h-4 w-4" /> : esRetiro ? <PackageX className="mr-2 h-4 w-4" /> : <PackageCheck className="mr-2 h-4 w-4" />}
              {sinCobro ? "Confirmar entrega sin cobro" : esRetiro ? "Confirmar retiro" : "Confirmar entrega"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

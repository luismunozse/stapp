"use client"

import { useId, useState, type ComponentProps } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { MoneyInput } from "@/components/ui/money-input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { DollarSign, FileText, Lock } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import { pendienteOrden } from "@/lib/ordenes/pendiente"
import { parseTrabajosARealizar } from "@/lib/ordenes/trabajo-a-realizar"
import { TrabajosARealizarInput } from "@/components/ordenes/trabajos-a-realizar-input"
import { DetalleCobroOrden } from "@/components/ordenes/detalle-cobro-orden"

interface OrdenCostosCardProps {
  ordenId: string
  presupuesto: number | null | undefined
  /** Lo que se va a hacer, un trabajo por línea; sale en la hoja de recepción en lugar de "Presupuesto estimado". */
  trabajoARealizar?: string | null
  costoFinal: number | null | undefined
  sena: number
  totalCobrado?: number
  descuentoCobro?: number
  /** Lo que bajaron la deuda las notas de crédito activas. */
  aplicadoNotasCredito?: number
  estadoCobro?: string
  estado?: string
  origenPresupuesto?: "cotizacion" | "manual" | null
  onUpdateField: (field: string, value: any) => void
  onCobrar?: () => void
  readOnly?: boolean
  /** Presupuestos, servicios y repuestos para el detalle con costo y ganancia.
   *  Solo para ADMIN: sin esto el detalle no se muestra. */
  detalle?: ComponentProps<typeof DetalleCobroOrden>["detalle"]
}

/**
 * Monto que se guarda solo al salir del campo. Únicamente si cambió: vaciarlo lo
 * borra, y un texto que no es un monto no se guarda (borraría el precio de antes).
 */
function MontoAutoguardado({
  id,
  valor,
  onGuardar,
}: {
  id: string
  valor: number | null | undefined
  onGuardar: (valor: number | null) => void
}) {
  const guardado = valor || null
  const [monto, setMonto] = useState(guardado)
  const [invalido, setInvalido] = useState(false)
  const [avisar, setAvisar] = useState(false)

  return (
    <>
      <MoneyInput
        id={id}
        value={monto}
        onValueChange={(n, info) => {
          setMonto(n)
          setInvalido(info.invalido)
          setAvisar(false)
        }}
        aria-describedby={avisar ? `${id}-error` : undefined}
        onBlur={() => {
          setAvisar(invalido)
          if (!invalido && (monto || null) !== guardado) onGuardar(monto || null)
        }}
      />
      {avisar && (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive-text">
          No entendemos ese monto y no se guardó. Escribilo así: 15.000 o 15.000,50.
        </p>
      )}
    </>
  )
}

export function OrdenCostosCard({
  ordenId,
  presupuesto,
  trabajoARealizar,
  costoFinal,
  sena,
  totalCobrado = 0,
  descuentoCobro = 0,
  aplicadoNotasCredito = 0,
  estadoCobro,
  estado,
  origenPresupuesto,
  onUpdateField,
  onCobrar,
  readOnly,
  detalle,
}: OrdenCostosCardProps) {
  const { formatPrice } = useCurrency()
  // La ficha monta la tarjeta dos veces (celular y escritorio): los ids no se pueden repetir.
  const idCampos = useId()
  const pendienteReal = Math.max(
    0,
    pendienteOrden({ costoFinal: costoFinal || 0, descuentoCobro, totalCobrado, aplicadoNotasCredito })
  )
  const fromCotizacion = origenPresupuesto === "cotizacion"
  const isLocked = fromCotizacion || readOnly
  // Fase cotización: el número operativo es el presupuesto (estimación previa a
  // la aprobación). Desde APROBADO en adelante (incl. el flujo express que entra
  // directo a EN_REPARACION) el número operativo es el costo final que se factura.
  const trabajos = parseTrabajosARealizar(trabajoARealizar)
  const enCotizacion = estado === "RECIBIDO" || estado === "EN_DIAGNOSTICO" || estado === "PRESUPUESTADO"

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <DollarSign className="h-4 w-4" />
          Presupuesto y costos
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Editable en cualquier estado: es lo que la hoja de recepción muestra en
            lugar de "Presupuesto estimado", y las órdenes ya en reparación (o
            creadas antes de que existiera el campo) también tienen que poder
            cargarlo antes de reimprimir. */}
        <div>
          <Label htmlFor={`${idCampos}-trabajo`} className="text-xs text-muted-foreground">
            Trabajo a realizar
          </Label>
          {readOnly ? (
            trabajos.length > 0 ? (
              <ul className="mt-1 space-y-0.5 text-sm">
                {trabajos.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm">—</p>
            )
          ) : (
            <div className="mt-1">
              <TrabajosARealizarInput
                id={`${idCampos}-trabajo`}
                key={`trabajo-${ordenId}`}
                value={trabajoARealizar}
                onCommit={(value) => onUpdateField("trabajoARealizar", value)}
              />
            </div>
          )}
        </div>
        {enCotizacion ? (
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Label htmlFor={isLocked ? undefined : `${idCampos}-presupuesto`} className="text-xs text-muted-foreground">Presupuesto</Label>
              {fromCotizacion && (
                <Badge variant="outline" className="text-xs leading-none h-4 gap-1">
                  <FileText className="h-2.5 w-2.5" />
                  Desde presupuesto
                </Badge>
              )}
            </div>
            {isLocked ? (
              <div className="flex items-center gap-2 h-9 px-3 rounded-md border bg-muted/50 text-sm">
                {fromCotizacion && <Lock className="h-3 w-3 text-muted-foreground" />}
                <span>{formatPrice(presupuesto || 0)}</span>
              </div>
            ) : (
              <MontoAutoguardado
                key={`presupuesto-${ordenId}-${presupuesto}`}
                id={`${idCampos}-presupuesto`}
                valor={presupuesto}
                onGuardar={(value) => onUpdateField("presupuesto", value)}
              />
            )}
          </div>
        ) : (
          <>
            {presupuesto != null && presupuesto > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                  {trabajos.length === 1 ? trabajos[0] : trabajos.length > 1 ? "Presupuesto total" : "Presupuesto estimado"}
                </span>
                <span className="text-muted-foreground">{formatPrice(presupuesto)}</span>
              </div>
            )}
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Label htmlFor={isLocked ? undefined : `${idCampos}-costo-final`} className="text-xs text-muted-foreground">Costo final</Label>
                {fromCotizacion && (
                  <Badge variant="outline" className="text-xs leading-none h-4 gap-1">
                    <FileText className="h-2.5 w-2.5" />
                    Desde presupuesto
                  </Badge>
                )}
              </div>
              {isLocked ? (
                <div className="flex items-center gap-2 h-9 px-3 rounded-md border bg-muted/50 text-sm">
                  {fromCotizacion && <Lock className="h-3 w-3 text-muted-foreground" />}
                  <span>{formatPrice(costoFinal || 0)}</span>
                </div>
              ) : (
                <MontoAutoguardado
                  key={`costoFinal-${ordenId}-${costoFinal}`}
                  id={`${idCampos}-costo-final`}
                  valor={costoFinal}
                  onGuardar={(value) => onUpdateField("costoFinal", value)}
                />
              )}
            </div>
          </>
        )}

        {detalle && <DetalleCobroOrden detalle={detalle} />}

        {costoFinal && costoFinal > 0 && (
          <div className="pt-3 border-t space-y-2">
            {sena > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Seña</span>
                <span className="text-info-text font-medium">{formatPrice(sena)}</span>
              </div>
            )}
            {totalCobrado > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Cobrado</span>
                <span className="text-success-text font-medium">{formatPrice(totalCobrado)}</span>
              </div>
            )}
            {descuentoCobro > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Descuento</span>
                <span className="text-muted-foreground">-{formatPrice(descuentoCobro)}</span>
              </div>
            )}
            <div className="flex justify-between items-center font-semibold">
              <span>Saldo</span>
              {/* Saldada: "$0" y no la píldora "Cobrado", que repetiría la línea
                  del total cobrado de arriba (que además dice cuánto). */}
              {pendienteReal <= 0 ? (
                <span className="text-lg text-success-text">{formatPrice(0)}</span>
              ) : (
                <span className="text-lg">{formatPrice(pendienteReal)}</span>
              )}
            </div>
            {onCobrar && !readOnly && estado !== "CANCELADO" && estado !== "SIN_REPARACION" && (
              <Button
                onClick={onCobrar}
                className="w-full mt-3"
                variant={estadoCobro === "COBRADO" ? "outline" : "default"}
              >
                <DollarSign className="h-4 w-4 mr-2" />
                {estadoCobro === "COBRADO" ? "Ver cobros" : "Cobrar"}
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

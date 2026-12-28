"use client"

import { useState } from "react"
import { z } from "zod"
import type { UseFormRegister, FieldErrors } from "react-hook-form"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Trash2, Lock, X } from "lucide-react"
import { useTipoDispositivoConfig } from "@/hooks/use-tipo-dispositivo-config"
import { useCurrency, useTerminologia } from "@/contexts/currency-context"
import { ejemplosEquipo } from "@/lib/rubros/ejemplos-equipo"
import { TipoDispositivoPicker } from "./tipo-dispositivo-picker"
import { CamposExtraFields } from "./campos-extra-fields"
import { AccesoriosPicker } from "./accesorios-picker"
import { FotosIngreso, type FotoPreview } from "./fotos-ingreso"
import { CodigoAccesoModal, resumenCodigoAcceso } from "./codigo-acceso-modal"
import {
  EstadoFisicoRecepcion,
  ESTADO_FISICO_FOCO_ID,
  type EstadoFisicoValor,
} from "./danos/estado-fisico-recepcion"
import type { CampoExtra, TipoDispositivoCustom } from "@/types"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"

/**
 * Schema y tipo de un equipo individual dentro de la recepcion multiple.
 * Vive aca (no en recepcion-form.tsx) porque es el modelo propio de esta
 * card; recepcion-form.tsx lo importa para armar el array `equipos`.
 */
export const equipoFormSchema = z.object({
  dispositivo: z.string().min(1, "Requerido"),
  tipoDispositivo: z.string().min(1, "Elegí el tipo"),
  marca: z.string().optional(),
  color: z.string().optional(),
  imei: z.string().optional(),
  problemaReportado: z.string().min(1, "Requerido"),
  codigoAccesoDispositivo: z.string().optional(),
})

export type EquipoFormValues = z.infer<typeof equipoFormSchema>

/** Id del boton "Sin daños visibles" del equipo `index` (0-based): unico por
 *  card, para que el formulario enfoque el del equipo que falta. */
export function estadoFisicoFocoIdEquipo(index: number): string {
  return `${ESTADO_FISICO_FOCO_ID}-equipo-${index + 1}`
}

interface RecepcionEquipoCardProps {
  index: number
  tipos: TipoDispositivoCustom[]
  tiposLoading: boolean
  tipoSeleccionado: string
  onTipoChange: (codigo: string) => void
  register: UseFormRegister<any>
  errors?: FieldErrors<EquipoFormValues>
  puedeQuitar: boolean
  onQuitar: () => void
  accesoriosSeleccionados: string[]
  onToggleAccesorio: (id: string) => void
  otroAccesorio: string
  onOtroAccesorioChange: (value: string) => void
  onOtroAccesorioAdd: () => void
  camposExtraValues: Record<string, any>
  onCampoExtraChange: (campo: CampoExtra, value: any) => void
  onProblemaQuickSelect: (texto: string) => void
  fotos: FotoPreview[]
  comprimiendo: boolean
  onFiles: (files: File[]) => void
  onRemoveFoto: (id: string) => void
  onFotoDescripcionChange: (id: string, value: string) => void
  labelFotos: string
  codigoAcceso: string
  onCodigoAccesoChange: (value: string) => void
  estadoFisico: EstadoFisicoValor
  onEstadoFisicoChange: (valor: EstadoFisicoValor) => void
  estadoFisicoObligatorio: boolean
  estadoFisicoError?: string
}

/**
 * Card de un equipo dentro de la recepcion multiple. Es su propio componente
 * (no un fragmento inline dentro de un .map()) porque necesita llamar a
 * useTipoDispositivoConfig con el tipo propio de este equipo, y la cantidad
 * de cards cambia cuando el mostrador agrega o quita un equipo. Un hook
 * llamado dentro de un .map() rompe las reglas de hooks de React porque la
 * cantidad de llamadas variaria entre renders.
 */
export function RecepcionEquipoCard(props: RecepcionEquipoCardProps) {
  const te = useTextosEquipo()
  const cfg = useTipoDispositivoConfig(props.tipos, props.tipoSeleccionado)
  const { rubro } = useCurrency()
  const term = useTerminologia()
  const ejemplos = ejemplosEquipo(props.tipoSeleccionado, rubro)
  const [codigoAccesoModalOpen, setCodigoAccesoModalOpen] = useState(false)

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">{te.Equipo} {props.index + 1}</CardTitle>
        {props.puedeQuitar && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={props.onQuitar}
            aria-label={`Quitar ${te.equipo} ${props.index + 1}`}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <TipoDispositivoPicker
          tipos={props.tipos}
          value={props.tipoSeleccionado}
          onChange={props.onTipoChange}
          loading={props.tiposLoading}
          error={props.errors?.tipoDispositivo?.message}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label htmlFor={`equipo-${props.index}-dispositivo`}>Modelo o descripción *</Label>
            <Input id={`equipo-${props.index}-dispositivo`} {...props.register(`equipos.${props.index}.dispositivo`)} placeholder={ejemplos.modelo} />
            {props.errors?.dispositivo && (
              <p className="text-sm text-destructive-text mt-1">{props.errors.dispositivo.message}</p>
            )}
          </div>
          {cfg.showMarca && (
            <div>
              <Label htmlFor={`equipo-${props.index}-marca`}>Marca</Label>
              <Input id={`equipo-${props.index}-marca`} {...props.register(`equipos.${props.index}.marca`)} placeholder={ejemplos.marca} />
            </div>
          )}
          {cfg.showColor && (
            <div>
              <Label htmlFor={`equipo-${props.index}-color`}>Color</Label>
              <Input id={`equipo-${props.index}-color`} {...props.register(`equipos.${props.index}.color`)} />
            </div>
          )}
          {cfg.showImei && (
            <div>
              <Label htmlFor={`equipo-${props.index}-serie`}>{cfg.config.campos?.imei?.label || term("serie")}</Label>
              <Input
                id={`equipo-${props.index}-serie`}
                {...props.register(`equipos.${props.index}.imei`)}
                placeholder={cfg.config.campos?.imei?.placeholder}
              />
            </div>
          )}
          {cfg.showPassword && (
            <div>
              <Label>Código de acceso</Label>
              <div className="mt-2">
                {props.codigoAcceso ? (
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setCodigoAccesoModalOpen(true)}
                      className="flex-1 justify-start font-normal"
                      aria-label="Editar código de acceso"
                    >
                      <Lock className="h-4 w-4 mr-2 shrink-0 text-muted-foreground" />
                      <span className="truncate">{resumenCodigoAcceso(props.codigoAcceso)}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => props.onCodigoAccesoChange("")}
                      aria-label="Quitar código de acceso"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setCodigoAccesoModalOpen(true)}
                    className="w-full justify-start font-normal text-muted-foreground"
                  >
                    <Lock className="h-4 w-4 mr-2" />
                    Agregar código de acceso
                  </Button>
                )}
              </div>
              <CodigoAccesoModal
                open={codigoAccesoModalOpen}
                onOpenChange={setCodigoAccesoModalOpen}
                value={props.codigoAcceso}
                onChange={props.onCodigoAccesoChange}
              />
            </div>
          )}
        </div>

        <CamposExtraFields
          campos={cfg.camposExtra}
          values={props.camposExtraValues}
          config={cfg.config}
          onChange={props.onCampoExtraChange}
        />

        <div>
          <Label htmlFor={`equipo-${props.index}-falla`}>Falla reportada *</Label>
          <Textarea id={`equipo-${props.index}-falla`} {...props.register(`equipos.${props.index}.problemaReportado`)} rows={2} />
          {props.errors?.problemaReportado && (
            <p className="text-sm text-destructive-text mt-1">{props.errors.problemaReportado.message}</p>
          )}
          {cfg.problemasComunes.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {cfg.problemasComunes.slice(0, 6).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => props.onProblemaQuickSelect(p)}
                  className="px-2 py-0.5 text-xs rounded border hover:bg-muted"
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>

        <AccesoriosPicker
          disponibles={cfg.accesoriosDisponibles}
          seleccionados={props.accesoriosSeleccionados}
          onToggle={props.onToggleAccesorio}
          otro={props.otroAccesorio}
          onOtroChange={props.onOtroAccesorioChange}
          onOtroAdd={props.onOtroAccesorioAdd}
        />

        {/* Estado fisico del equipo al recibirlo, sobre el dibujo de SU tipo */}
        <EstadoFisicoRecepcion
          codigoTipo={props.tipoSeleccionado || null}
          valor={props.estadoFisico}
          onChange={props.onEstadoFisicoChange}
          obligatorio={props.estadoFisicoObligatorio}
          error={props.estadoFisicoError}
          focoId={estadoFisicoFocoIdEquipo(props.index)}
        />

        <FotosIngreso
          label={props.labelFotos}
          fotos={props.fotos}
          comprimiendo={props.comprimiendo}
          onFiles={props.onFiles}
          onRemove={props.onRemoveFoto}
          onDescripcionChange={props.onFotoDescripcionChange}
        />
      </CardContent>
    </Card>
  )
}

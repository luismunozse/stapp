"use client"

import { useEffect, useState, type FormEvent } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FormActionBar } from "@/components/ui/form-action-bar"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MoneyInput } from "@/components/ui/money-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { AvisoNoCargo } from "@/components/ordenes/aviso-no-cargo"
import { AvisoPrecioMayorista } from "@/components/ordenes/precio-mayorista"
import { ListaServicios, useServiciosDelTaller } from "@/components/servicios/lista-servicios"
import { SelectorVariante } from "@/components/servicios/selector-variante"
import { useCurrency } from "@/contexts/currency-context"
import { useTextosEquipo } from "@/hooks/use-textos-equipo"
import { useTiposDispositivo } from "@/hooks/use-tipos-dispositivo"
import { HORA_MANTENIMIENTOS_LOCAL } from "@/lib/cron-config"
import { FRECUENCIAS, textoFrecuencia } from "@/lib/mantenimientos/fechas"
import type { Mantenimiento } from "@/lib/mantenimientos/mantenimiento"
import { mensajeDeError, pedirApi } from "@/lib/pedir-api"
import { aplicarDescuento } from "@/lib/precios"
import { buscarVariante } from "@/lib/servicios/variantes"
import { getZonedParts, todayInTimeZone } from "@/lib/timezone"

const SIN_TECNICO = "_sin_tecnico_"

const NOMBRE_FRECUENCIA: Record<(typeof FRECUENCIAS)[number], string> = {
  1: "Todos los meses",
  2: "Cada 2 meses",
  3: "Cada 3 meses",
  6: "Cada 6 meses",
  12: "Una vez por año",
}

interface Props {
  open: boolean
  clienteId: string
  /** % del cliente mayorista (0 = no es). */
  descuentoPct: number
  mantenimiento: Mantenimiento | null
  onClose: () => void
  onSuccess: () => void
}

export function MantenimientoForm(props: Props) {
  return (
    <Dialog open={props.open} onOpenChange={(abierto) => !abierto && props.onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.mantenimiento ? "Editar mantenimiento" : "Programar mantenimiento"}</DialogTitle>
        </DialogHeader>
        {/* Se monta con cada apertura: arranca siempre con los datos actuales. */}
        <Campos {...props} />
      </DialogContent>
    </Dialog>
  )
}

function Campos({ clienteId, descuentoPct, mantenimiento: actual, onClose, onSuccess }: Props) {
  const { timezone } = useCurrency()
  const hoy = todayInTimeZone(timezone)
  const hora = getZonedParts(new Date(), timezone).hour
  const { equipo, Equipos } = useTextosEquipo()

  const { servicios, error: serviciosError, reintentar } = useServiciosDelTaller(true, actual?.servicioId ?? null)
  const { tipos, loading: cargandoTipos, error: tiposError, refetch: reintentarTipos } = useTiposDispositivo()
  const tecnicos = useTecnicos(actual?.sucursalId ?? null)

  const [servicioId, setServicioId] = useState<string | null>(actual?.servicioId ?? null)
  const [eligiendoServicio, setEligiendoServicio] = useState(false)
  const [variante, setVariante] = useState<string | null>(actual?.variante ?? null)
  const [tipo, setTipo] = useState(actual?.tipoDispositivo ?? "")
  const [descripcion, setDescripcion] = useState(actual?.descripcion ?? "")
  const [fecha, setFecha] = useState(actual?.proximaFecha ?? "")
  const [cadaMeses, setCadaMeses] = useState(actual?.cadaMeses ?? 1)
  const [conPrecioFijo, setConPrecioFijo] = useState(actual?.precioFijo != null)
  const [precioFijo, setPrecioFijo] = useState<number | null>(actual?.precioFijo ?? null)
  const [tecnicoId, setTecnicoId] = useState<string | null>(actual?.tecnicoId ?? null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const servicio = servicios?.find((s) => s.id === servicioId) ?? null
  const varianteElegida = servicio && variante ? buscarVariante(servicio.variantes, variante) : null
  const precioLista = servicio ? (varianteElegida?.precio ?? servicio.precio) : null
  const precioHoy = precioLista !== null && descuentoPct > 0 ? aplicarDescuento(precioLista, descuentoPct) : precioLista
  // El día elegido puede no ser el de la fecha: uno del 31 cae el 28 en febrero.
  const mismaFecha = actual !== null && fecha === actual.proximaFecha
  const dia = mismaFecha ? actual.diaDelMes : Number(fecha.slice(8))

  const guardar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const falta = !servicio
      ? "Elegí un servicio"
      : !tipo
        ? `Elegí el tipo de ${equipo}`
        : !descripcion.trim()
          ? "Escribí una descripción"
          : !fecha
            ? "Elegí una fecha"
            : conPrecioFijo && precioFijo === null
              ? "Escribí el precio fijo o elegí el de la lista"
              : null
    if (falta) {
      setError(falta)
      return
    }

    setGuardando(true)
    setError(null)
    const porDefecto = "No se pudo guardar el mantenimiento"
    try {
      const datos = {
        servicioId,
        variante: varianteElegida?.nombre ?? null,
        tipoDispositivo: tipo,
        descripcion: descripcion.trim(),
        precioFijo: conPrecioFijo ? precioFijo : null,
        tecnicoId,
        // La ficha pudo quedar abierta de antes de que se creara la orden de hoy:
        // mandar la fecha que nadie tocó volvería el mantenimiento para atrás.
        ...(mismaFecha ? {} : { proximaFecha: fecha }),
        cadaMeses,
      }
      await pedirApi(
        actual ? `/api/mantenimientos/${actual.id}` : "/api/mantenimientos",
        {
          method: actual ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(actual ? datos : { clienteId, ...datos }),
        },
        porDefecto,
      )
      toast.success("Mantenimiento guardado")
      onSuccess()
    } catch (err) {
      setError(mensajeDeError(err, porDefecto))
    } finally {
      setGuardando(false)
    }
  }

  return (
    // noValidate: los avisos salen todos en el mismo lugar y con nuestras palabras.
    <form onSubmit={guardar} noValidate className="space-y-4">
      <div className="space-y-2" role="group" aria-labelledby="mantenimiento-servicio">
        <div id="mantenimiento-servicio" className="text-sm font-medium leading-none">Servicio *</div>
        {serviciosError ? (
          <AvisoNoCargo que="los servicios" onReintentar={reintentar} />
        ) : !servicios ? (
          <p className="text-sm text-muted-foreground">Cargando servicios...</p>
        ) : servicio && !eligiendoServicio ? (
          <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
            <span className="min-w-0 break-words font-medium">{servicio.nombre}</span>
            <Button type="button" size="sm" variant="ghost" aria-label="Cambiar servicio" onClick={() => setEligiendoServicio(true)}>
              Cambiar
            </Button>
          </div>
        ) : (
          <ListaServicios
            servicios={servicios}
            onElegir={(s) => {
              if (s.id !== servicioId) {
                setVariante(null)
                // Un precio en pesos no vale para un servicio en dólares.
                if (s.moneda !== (servicio?.moneda ?? null)) setPrecioFijo(null)
              }
              setServicioId(s.id)
              setEligiendoServicio(false)
            }}
          />
        )}
        {servicio && !eligiendoServicio && servicio.variantes.length > 0 && (
          <SelectorVariante
            key={servicio.id}
            variantes={servicio.variantes}
            value={varianteElegida?.nombre ?? null}
            moneda={servicio.moneda}
            onChange={(v) => setVariante(v?.nombre ?? null)}
          />
        )}
      </div>

      <div>
        <Label htmlFor="mantenimiento-descripcion">Descripción</Label>
        <Input
          id="mantenimiento-descripcion"
          value={descripcion}
          maxLength={120}
          autoComplete="off"
          onChange={(e) => setDescripcion(e.target.value)}
          aria-describedby="mantenimiento-descripcion-ayuda"
        />
        <p id="mantenimiento-descripcion-ayuda" className="mt-1 text-xs text-muted-foreground">
          A qué se le hace. Sale como {equipo} en la orden: por ejemplo, &quot;{Equipos} de la empresa&quot;.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="mantenimiento-tipo">Tipo de {equipo}</Label>
          {tiposError ? (
            <AvisoNoCargo que={`los tipos de ${equipo}`} onReintentar={reintentarTipos} />
          ) : (
            <Select value={tipo} onValueChange={setTipo} disabled={cargandoTipos}>
              <SelectTrigger id="mantenimiento-tipo"><SelectValue placeholder="Elegí uno" /></SelectTrigger>
              <SelectContent>
                {tipos.map((t) => <SelectItem key={t.codigo} value={t.codigo}>{t.nombre}</SelectItem>)}
                {/* El guardado puede ser uno que el taller desactivó después. */}
                {tipo && !tipos.some((t) => t.codigo === tipo) && <SelectItem value={tipo}>{tipo}</SelectItem>}
              </SelectContent>
            </Select>
          )}
        </div>
        <div>
          <Label htmlFor="mantenimiento-tecnico">Técnico</Label>
          {tecnicos.error ? (
            <AvisoNoCargo que="los técnicos" onReintentar={tecnicos.reintentar} />
          ) : (
            <Select value={tecnicoId ?? SIN_TECNICO} onValueChange={(t) => setTecnicoId(t === SIN_TECNICO ? null : t)}>
              <SelectTrigger id="mantenimiento-tecnico"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={SIN_TECNICO}>Sin asignar</SelectItem>
                {tecnicos.lista.map((t) => <SelectItem key={t.id} value={t.id}>{t.nombre}</SelectItem>)}
                {tecnicoId && !tecnicos.lista.some((t) => t.id === tecnicoId) && (
                  <SelectItem value={tecnicoId}>{actual?.tecnico ?? "Técnico asignado"}</SelectItem>
                )}
              </SelectContent>
            </Select>
          )}
        </div>
        <div>
          <Label htmlFor="mantenimiento-fecha">{actual ? "Próxima orden" : "Primera orden"}</Label>
          <Input id="mantenimiento-fecha" type="date" value={fecha} min={hoy} onChange={(e) => setFecha(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="mantenimiento-frecuencia">Se repite</Label>
          <Select value={String(cadaMeses)} onValueChange={(n) => setCadaMeses(Number(n))}>
            <SelectTrigger id="mantenimiento-frecuencia"><SelectValue /></SelectTrigger>
            <SelectContent>
              {FRECUENCIAS.map((n) => <SelectItem key={n} value={String(n)}>{NOMBRE_FRECUENCIA[n]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      {fecha && (
        <p className="text-xs text-muted-foreground">
          {textoFrecuencia(dia, cadaMeses)}, desde las 8 de la mañana.
          {dia > 28 && ` Si el mes no llega al ${dia}, se crea el último día.`}
          {fecha === hoy && hora >= HORA_MANTENIMIENTOS_LOCAL && hora < 23 && " La de hoy se crea en la próxima hora."}
        </p>
      )}

      <div className="space-y-2">
        <div>
          <Label htmlFor="mantenimiento-precio">Precio</Label>
          <Select value={conPrecioFijo ? "fijo" : "lista"} onValueChange={(v) => setConPrecioFijo(v === "fijo")}>
            <SelectTrigger id="mantenimiento-precio"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="lista">El de la lista</SelectItem>
              <SelectItem value="fijo">Uno fijo para este cliente</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {conPrecioFijo ? (
          <div>
            <Label htmlFor="mantenimiento-precio-fijo">Precio fijo{servicio?.moneda ? ` (${servicio.moneda})` : ""}</Label>
            <MoneyInput id="mantenimiento-precio-fijo" value={precioFijo} onValueChange={setPrecioFijo} />
            <p className="mt-1 text-xs text-muted-foreground">No cambia aunque cambies el precio en tu lista.</p>
          </div>
        ) : precioLista === 0 ? (
          <p className="text-xs text-warning-text">Este servicio está en $0 en tu lista: la orden se va a crear sin precio.</p>
        ) : servicio ? (
          <div>
            <p className="text-xs text-muted-foreground">
              Hoy sería <PrecioEnMoneda monto={precioHoy} moneda={servicio.moneda} />. Cada orden toma el precio que tenga el servicio ese día.
            </p>
            <AvisoPrecioMayorista pct={descuentoPct} lista={precioLista} precio={precioHoy} moneda={servicio.moneda} />
          </div>
        ) : null}
      </div>

      {error && <p role="alert" className="text-sm text-destructive-text">{error}</p>}

      <FormActionBar inDialog>
        <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
        <Button type="submit" disabled={guardando}>{guardando ? "Guardando..." : "Guardar"}</Button>
      </FormActionBar>
    </form>
  )
}

/** Técnicos de la sucursal del mantenimiento o, si es nuevo, de la que va a tener. */
function useTecnicos(sucursalId: string | null) {
  const [lista, setLista] = useState<{ id: string; nombre: string }[]>([])
  const [error, setError] = useState(false)
  const [intento, setIntento] = useState(0)

  useEffect(() => {
    let vigente = true
    const url = sucursalId ? `/api/tecnicos?sucursalId=${encodeURIComponent(sucursalId)}` : "/api/tecnicos?alcance=escritura"
    pedirApi(url, { cache: "no-store" }, "No pudimos cargar los técnicos.")
      .then((res) => res.json())
      .then((data) => {
        if (!vigente) return
        setLista(((data ?? []) as any[]).filter((t) => t.activo !== false).map((t) => ({ id: t.id, nombre: t.nombre })))
        setError(false)
      })
      .catch(() => { if (vigente) setError(true) })
    return () => { vigente = false }
  }, [sucursalId, intento])

  return { lista, error, reintentar: () => setIntento((n) => n + 1) }
}

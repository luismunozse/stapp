"use client"

import { useEffect, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MoneyInput } from "@/components/ui/money-input"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { SelectorVariante } from "@/components/servicios/selector-variante"
import { useCurrency } from "@/contexts/currency-context"
import { pedirApi } from "@/lib/pedir-api"
import { leerVariantes, coincideBusqueda } from "@/lib/servicios/variantes"
import {
  MAX_SERVICIOS_ALTA,
  resolverServicioAlta,
  servicioAltaDesdeCatalogo,
  type ServicioAlta,
  type ServicioDeCatalogo,
} from "@/lib/servicios/servicios-alta"
import { AvisoNoCargo } from "./aviso-no-cargo"
import { AvisoConversion, motivoBloqueoDivisa, type CotizacionLineaNueva } from "./divisa-orden"
import { AvisoPrecioMayorista } from "./precio-mayorista"

/** Desde esta cantidad de servicios, la lista trae buscador. */
const MIN_PARA_BUSCAR = 8

interface ServiciosAltaProps {
  servicios: ServicioAlta[]
  onChange: (servicios: ServicioAlta[]) => void
  /** Marca y modelo de la orden: elige solo el precio del modelo que coincide. */
  equipo: string
  /** % del cliente mayorista (0 = no es). */
  descuentoPct: number
  cotizacion: CotizacionLineaNueva
  /** Suma en moneda local; null si falta la cotización de alguno. */
  total: number | null
}

/** Servicios de la lista del taller, elegidos al crear la orden. */
export function ServiciosAlta({ servicios, onChange, equipo, descuentoPct, cotizacion, total }: ServiciosAltaProps) {
  const { formatPrice } = useCurrency()
  const [abierto, setAbierto] = useState(false)
  const [busqueda, setBusqueda] = useState("")
  const [catalogo, setCatalogo] = useState<ServicioDeCatalogo[] | null>(null)
  const [error, setError] = useState(false)
  const [intento, setIntento] = useState(0)
  // Servicio en divisa que no se puede cargar hoy (sin cotización, función apagada).
  const [bloqueado, setBloqueado] = useState<ServicioDeCatalogo | null>(null)

  // La lista se pide recién al abrirla: la mayoría de las órdenes no la usa.
  useEffect(() => {
    if (!abierto || catalogo) return
    let vigente = true
    pedirApi("/api/servicios", { cache: "no-store" }, "No pudimos cargar los servicios.")
      .then((res) => res.json())
      .then((data) => {
        if (!vigente) return
        setCatalogo(
          ((data?.servicios ?? []) as any[]).map((s) => ({
            id: s.id,
            nombre: s.nombre,
            precio: Number(s.precio) || 0,
            moneda: s.moneda ?? null,
            variantes: leerVariantes(s.variantes),
          })),
        )
        setError(false)
      })
      .catch(() => { if (vigente) setError(true) })
    return () => { vigente = false }
  }, [abierto, catalogo, intento])

  const cambiar = (indice: number, cambios: Partial<ServicioAlta>) =>
    onChange(servicios.map((s, i) => (i === indice ? { ...s, ...cambios } : s)))

  const elegir = (servicio: ServicioDeCatalogo) => {
    if (motivoBloqueoDivisa(servicio.moneda, cotizacion)) {
      setBloqueado(servicio)
      return
    }
    onChange([...servicios, servicioAltaDesdeCatalogo(servicio)])
    cerrar()
  }

  const cerrar = () => {
    setAbierto(false)
    setBusqueda("")
    setBloqueado(null)
  }

  const encontrados = (catalogo ?? []).filter((s) => coincideBusqueda(s.nombre, busqueda))

  return (
    <div
      role="group"
      aria-labelledby="servicios-alta-titulo"
      className="space-y-2"
      // Enter en un campo envía el formulario de la orden, que pasa al paso siguiente:
      // acá se está buscando un servicio o corrigiendo un precio.
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault()
      }}
    >
      <div className="text-sm font-medium leading-none" id="servicios-alta-titulo">Servicios (opcional)</div>

      {servicios.map((s, i) => (
        <LineaServicioAlta
          // El mismo servicio puede estar dos veces, así que la clave lleva la posición: al quitar
          // uno, la línea reutiliza el estado de la otra. Por eso no guarda copias de sus datos.
          key={`${s.servicioId}-${i}`}
          id={`servicio-alta-${i}`}
          servicio={s}
          equipo={equipo}
          descuentoPct={descuentoPct}
          cotizacion={cotizacion}
          onChange={(cambios) => cambiar(i, cambios)}
          onQuitar={() => onChange(servicios.filter((_, j) => j !== i))}
        />
      ))}

      {servicios.length > 1 && total !== null && (
        <div className="flex justify-between px-1 text-sm font-medium">
          <span>Total servicios</span>
          <span>{formatPrice(total)}</span>
        </div>
      )}

      {abierto ? (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          {error && !catalogo ? (
            <AvisoNoCargo que="los servicios" onReintentar={() => setIntento((n) => n + 1)}>
              Podés crear la orden igual y agregarlos después.
            </AvisoNoCargo>
          ) : !catalogo ? (
            <p className="text-sm text-muted-foreground">Cargando servicios...</p>
          ) : catalogo.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Todavía no cargaste servicios. Los creás en la sección Servicios del menú.
            </p>
          ) : (
            <>
              {catalogo.length >= MIN_PARA_BUSCAR && (
                <Input
                  aria-label="Buscar servicio"
                  placeholder="Buscar servicio..."
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                />
              )}
              {encontrados.length === 0 ? (
                <p className="text-sm text-muted-foreground">Ningún servicio coincide.</p>
              ) : (
                <ul aria-label="Servicios de tu lista" className="max-h-60 divide-y overflow-y-auto rounded-md border bg-background">
                  {encontrados.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => elegir(s)}
                        className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent"
                      >
                        <span className="min-w-0 break-words">{s.nombre}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {s.variantes.length > 0 ? "por modelo" : <PrecioEnMoneda monto={s.precio} moneda={s.moneda} />}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {bloqueado?.moneda && (
                <AvisoConversion moneda={bloqueado.moneda} precioOrigen={null} nombre={bloqueado.nombre} cotizacion={cotizacion} />
              )}
            </>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={cerrar}>Cancelar</Button>
        </div>
      ) : (
        servicios.length < MAX_SERVICIOS_ALTA && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAbierto(true)}>
            <Plus className="mr-1 h-4 w-4" />
            Agregar servicio
          </Button>
        )
      )}
    </div>
  )
}

interface AvisoSumaServiciosProps {
  presupuesto: number | null | undefined
  suma: number
  onUsar: () => void
}

/** Debajo del presupuesto: de dónde sale el monto o, si se escribió otro a mano, cuánto suman los servicios. */
export function AvisoSumaServicios({ presupuesto, suma, onUsar }: AvisoSumaServiciosProps) {
  const { formatPrice } = useCurrency()
  if (typeof presupuesto === "number" && Math.abs(presupuesto - suma) < 0.005) {
    return <p className="mt-1 text-xs text-muted-foreground">Es la suma de los servicios. Podés cambiarlo.</p>
  }
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>Los servicios suman {formatPrice(suma)}</span>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-11 px-1 text-xs lg:h-6"
        aria-label={`Usar ${formatPrice(suma)} como presupuesto`}
        onClick={onUsar}
      >
        Usar
      </Button>
    </p>
  )
}

interface LineaServicioAltaProps {
  id: string
  servicio: ServicioAlta
  equipo: string
  descuentoPct: number
  cotizacion: CotizacionLineaNueva
  onChange: (cambios: Partial<ServicioAlta>) => void
  onQuitar: () => void
}

function LineaServicioAlta({ id, servicio, equipo, descuentoPct, cotizacion, onChange, onQuitar }: LineaServicioAltaProps) {
  const { nombre, variante, autoelegida, precioLista, precio } = resolverServicioAlta(servicio, equipo, descuentoPct)
  // Lo que se está escribiendo en la cantidad (puede quedar vacío un momento);
  // null = no se está escribiendo y se ve la de la línea.
  const [cantidadEscrita, setCantidadEscrita] = useState<string | null>(null)
  // Un precio que no se entiende no llega a la orden: al salir del campo se
  // vuelve a montar con el último válido.
  const [precioInvalido, setPrecioInvalido] = useState(false)
  const [montaje, setMontaje] = useState(0)

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-words pt-1 text-sm font-medium">{nombre}</span>
        <IconButton type="button" label={`Quitar ${servicio.nombre}`} variant="ghost" className="h-8 w-8 shrink-0" onClick={onQuitar}>
          <Trash2 className="h-4 w-4 text-destructive-text" />
        </IconButton>
      </div>
      {servicio.variantes.length > 0 && (
        <SelectorVariante
          // Si el modelo cambia solo (cambió el equipo), el selector arranca de nuevo.
          key={autoelegida ? variante : "manual"}
          variantes={servicio.variantes}
          value={variante}
          autoelegida={autoelegida}
          moneda={servicio.moneda}
          onChange={(v) => onChange({ variante: v ? { nombre: v.nombre } : null, precioManual: null })}
        />
      )}
      <div className="grid grid-cols-[5rem_1fr] gap-3">
        <div>
          <Label htmlFor={`${id}-cantidad`} className="text-xs">Cantidad</Label>
          <Input
            id={`${id}-cantidad`}
            type="number"
            inputMode="numeric"
            min="1"
            value={cantidadEscrita ?? String(servicio.cantidad)}
            onChange={(e) => {
              setCantidadEscrita(e.target.value)
              onChange({ cantidad: Math.max(1, parseInt(e.target.value, 10) || 1) })
            }}
            onBlur={() => setCantidadEscrita(null)}
          />
        </div>
        <div>
          <Label htmlFor={`${id}-precio`} className="text-xs">Precio{servicio.moneda ? ` (${servicio.moneda})` : ""}</Label>
          <MoneyInput
            key={montaje}
            id={`${id}-precio`}
            value={precio}
            onValueChange={(monto, { invalido }) => {
              setPrecioInvalido(invalido)
              // Borrar el campo para reescribirlo no cambia nada hasta que haya un monto.
              if (monto !== null) onChange({ precioManual: monto })
            }}
            onBlur={() => {
              if (!precioInvalido) return
              setPrecioInvalido(false)
              setMontaje((n) => n + 1)
            }}
          />
        </div>
      </div>
      <AvisoPrecioMayorista pct={descuentoPct} lista={precioLista} precio={precio} moneda={servicio.moneda} />
      {precio === 0 && (
        <p className="text-xs text-muted-foreground">Este servicio no tiene precio en tu lista. Escribilo acá.</p>
      )}
      {servicio.moneda && (
        <AvisoConversion moneda={servicio.moneda} precioOrigen={precio} nombre={servicio.nombre} cotizacion={cotizacion} />
      )}
    </div>
  )
}

"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Car } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCurrency } from "@/contexts/currency-context"
import { nombreVehiculo, rubroConVehiculos, type Vehiculo } from "@/lib/vehiculos/vehiculo"

interface Props {
  /** Con un cliente elegido, al enfocar se ofrecen sus vehículos. */
  clienteId?: string | null
  onSelect: (vehiculo: Vehiculo) => void
  disabled?: boolean
}

/**
 * Atajo para completar un formulario con un vehículo ya cargado. No guarda nada
 * por sí mismo: la orden se vincula por la patente. Fuera del rubro automotor
 * no se muestra.
 */
export function VehiculoSelector({ clienteId, onSelect, disabled }: Props) {
  const { rubro } = useCurrency()
  const activo = rubroConVehiculos(rubro)
  const id = useId()
  const contenedor = useRef<HTMLDivElement>(null)
  const [texto, setTexto] = useState("")
  const [abierto, setAbierto] = useState(false)
  const [resultado, setResultado] = useState<{ clave: string; vehiculos: Vehiculo[] } | null>(null)

  const busqueda = texto.trim()
  const clave = busqueda.length >= 2
    ? `search=${encodeURIComponent(busqueda)}`
    : clienteId ? `clienteId=${encodeURIComponent(clienteId)}` : ""

  useEffect(() => {
    if (!activo || !abierto || !clave) return
    const controller = new AbortController()
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/vehiculos?${clave}&limit=10`, { signal: controller.signal })
        if (!res.ok) return
        const data = await res.json()
        setResultado({ clave, vehiculos: data.data ?? [] })
      } catch {
        // Sin conexión los datos se cargan a mano, como siempre.
      }
    }, busqueda ? 300 : 0)
    return () => { clearTimeout(t); controller.abort() }
  }, [activo, abierto, clave, busqueda])

  if (!activo) return null
  const vehiculos = resultado?.clave === clave ? resultado.vehiculos : null
  const mostrar = abierto && !!clave && vehiculos !== null && (vehiculos.length > 0 || !!busqueda)

  return (
    <div
      ref={contenedor}
      className="relative"
      onBlur={(e) => { if (!contenedor.current?.contains(e.relatedTarget as Node | null)) setAbierto(false) }}
    >
      <Label htmlFor={id}>Vehículo ya cargado</Label>
      <div className="relative">
        <Car className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          id={id}
          value={texto}
          disabled={disabled}
          autoComplete="off"
          placeholder="Buscar por patente, modelo o cliente..."
          className="pl-10"
          onFocus={() => setAbierto(true)}
          onChange={(e) => { setTexto(e.target.value); setAbierto(true) }}
          onKeyDown={(e) => {
            // Enter acá no envía el formulario: elige si hay un único resultado.
            if (e.key === "Enter") {
              e.preventDefault()
              if (mostrar && vehiculos?.length === 1) elegir(vehiculos[0])
            }
          }}
        />
      </div>
      {mostrar && (
        <ul className="absolute z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
          {vehiculos.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => elegir(v)}
                className="flex min-h-11 w-full items-center justify-between gap-2 rounded px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{nombreVehiculo(v)}</span>
                  <span className="block truncate text-xs text-muted-foreground">{v.cliente?.nombre ?? "Sin cliente"}</span>
                </span>
                <span className="shrink-0">{v.patente}</span>
              </button>
            </li>
          ))}
          {vehiculos.length === 0 && (
            <li className="px-3 py-2 text-sm text-muted-foreground">No está cargado. Completá los datos abajo.</li>
          )}
        </ul>
      )}
    </div>
  )

  function elegir(v: Vehiculo) {
    setTexto("")
    setAbierto(false)
    onSelect(v)
  }
}

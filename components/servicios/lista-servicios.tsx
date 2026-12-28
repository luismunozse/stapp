"use client"

import { useEffect, useState } from "react"
import { Input } from "@/components/ui/input"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { pedirApi } from "@/lib/pedir-api"
import { coincideBusqueda, leerVariantes } from "@/lib/servicios/variantes"
import type { ServicioDeCatalogo } from "@/lib/servicios/servicios-alta"

/** Desde esta cantidad de servicios, la lista trae buscador. */
const MIN_PARA_BUSCAR = 8

/**
 * Servicios activos del taller. Se piden recién cuando `pedir` es true; `null` = todavía no llegaron.
 * `conservarId` suma ese servicio aunque esté desactivado: es el que ya estaba elegido.
 */
export function useServiciosDelTaller(pedir: boolean, conservarId: string | null = null) {
  const [servicios, setServicios] = useState<ServicioDeCatalogo[] | null>(null)
  const [error, setError] = useState(false)
  const [intento, setIntento] = useState(0)

  useEffect(() => {
    if (!pedir || servicios) return
    let vigente = true
    pedirApi(`/api/servicios${conservarId ? "?incluirInactivos=true" : ""}`, { cache: "no-store" }, "No pudimos cargar los servicios.")
      .then((res) => res.json())
      .then((data) => {
        if (!vigente) return
        setServicios(
          ((data?.servicios ?? []) as any[]).filter((s) => s.activo !== false || s.id === conservarId).map((s) => ({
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
  }, [pedir, conservarId, servicios, intento])

  return { servicios, error: error && !servicios, reintentar: () => setIntento((n) => n + 1) }
}

interface ListaServiciosProps {
  servicios: ServicioDeCatalogo[]
  onElegir: (servicio: ServicioDeCatalogo) => void
}

/** Lista para elegir un servicio, con buscador si son muchos. */
export function ListaServicios({ servicios, onElegir }: ListaServiciosProps) {
  const [busqueda, setBusqueda] = useState("")
  const encontrados = servicios.filter((s) => coincideBusqueda(s.nombre, busqueda))

  if (servicios.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Todavía no cargaste servicios. Los creás en la sección Servicios del menú.
      </p>
    )
  }

  return (
    <>
      {servicios.length >= MIN_PARA_BUSCAR && (
        <Input
          aria-label="Buscar servicio"
          placeholder="Buscar servicio..."
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          // La lista va adentro de un formulario: Enter lo enviaría sin haber elegido nada.
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault() }}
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
                onClick={() => onElegir(s)}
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
    </>
  )
}

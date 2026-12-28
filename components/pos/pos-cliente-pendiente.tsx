"use client"

import { useEffect, useRef, useState } from "react"
import { Search, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TipoPrecioBadge } from "@/components/clientes/tipo-precio-badge"
import { AvisoFallo } from "@/components/ventas/aviso-fallo"
import { TELEFONO_REPETIDO } from "@/lib/clientes/telefono-repetido"
import { leerApi } from "@/lib/pedir-api"
import { descuentoClientePct } from "@/lib/precios"
import type { PosCliente } from "./pos-types"

interface ClienteResult {
  id: string
  nombre: string
  telefono: string | null
  tipoPrecio?: string | null
  descuentoPct?: number | null
}

interface PosClientePendienteProps {
  /** Lo que el cajero ya tipeó en el carrito sin elegir un cliente registrado. */
  cliente: PosCliente
  /** `descuentoPct`: % del cliente elegido si es mayorista (sin él, 0). */
  onSelect: (cliente: PosCliente, descuentoPct?: number) => void
}

/**
 * Una venta con saldo pendiente necesita un cliente registrado (la deuda queda
 * en su cuenta). Antes el botón de fiar aparecía gris y había que cerrar el
 * cobro, buscar el cliente en el carrito y volver: acá se busca o se da de
 * alta sin salir del cobro.
 */
export function PosClientePendiente({ cliente, onSelect }: PosClientePendienteProps) {
  const [query, setQuery] = useState("")
  // De qué búsqueda son: mientras no coincida con lo tipeado no se muestra nada,
  // ni los resultados de antes ni un "no hay clientes" que todavía no se sabe.
  const [busqueda, setBusqueda] = useState<{ de: string; items: ClienteResult[]; fallo: boolean } | null>(null)
  const [intento, setIntento] = useState(0)
  const [creando, setCreando] = useState(false)
  const [nuevo, setNuevo] = useState(false)
  const [nombre, setNombre] = useState(cliente.nombre)
  const [telefono, setTelefono] = useState(cliente.telefono)
  const [error, setError] = useState<string | null>(null)
  /** El teléfono ya está en otra ficha; `quienes` null = no puede ver de quién es. */
  const [repetido, setRepetido] = useState<{ quienes: string | null } | null>(null)
  // Una clave por datos cargados: un doble toque en "Crear" o un reintento sin
  // respuesta devuelven el mismo cliente; si corrigió los datos, es otra alta.
  const alta = useRef<{ datos: string; clave: string } | null>(null)

  const q = query.trim()

  useEffect(() => {
    if (!q) return
    let cancelado = false
    const timer = setTimeout(async () => {
      try {
        const data = await leerApi(`/api/clientes?search=${encodeURIComponent(q)}&limit=6`)
        const items = data.data ?? (Array.isArray(data) ? data : [])
        if (!cancelado) setBusqueda({ de: q, items, fallo: false })
      } catch {
        if (!cancelado) setBusqueda({ de: q, items: [], fallo: true })
      }
    }, 250)
    return () => {
      cancelado = true
      clearTimeout(timer)
    }
  }, [q, intento])

  const actual = q && busqueda?.de === q ? busqueda : null

  const crear = async (permitirTelefonoRepetido = false) => {
    const datos = { nombre: nombre.trim(), telefono: telefono.trim() }
    if (!datos.nombre || !datos.telefono) {
      setError("Completá nombre y teléfono")
      return
    }
    const firma = JSON.stringify(datos)
    if (alta.current?.datos !== firma) alta.current = { datos: firma, clave: crypto.randomUUID() }

    setCreando(true)
    setError(null)
    setRepetido(null)
    try {
      const res = await fetch("/api/clientes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...datos,
          idempotencyKey: alta.current.clave,
          ...(permitirTelefonoRepetido ? { permitirTelefonoRepetido: true } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 409 && data?.code === TELEFONO_REPETIDO) {
        setRepetido({ quienes: data.quienes ?? null })
        return
      }
      if (!res.ok || !data?.id) {
        setError(data?.error || "No se pudo crear el cliente")
        return
      }
      onSelect(
        { id: data.id, nombre: data.nombre ?? datos.nombre, telefono: data.telefono ?? datos.telefono },
        descuentoClientePct(data)
      )
    } catch {
      setError("No se pudo crear el cliente")
    } finally {
      setCreando(false)
    }
  }

  const volverABuscar = (texto?: string) => {
    if (texto !== undefined) setQuery(texto)
    setNuevo(false)
    setError(null)
    setRepetido(null)
  }

  return (
    <div className="space-y-2 rounded-lg border border-warning/30 bg-warning-50 p-3">
      <p className="text-sm font-medium text-warning-text">
        ¿A quién le queda el saldo? Elegí o creá el cliente.
      </p>

      {!nuevo ? (
        <>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nombre o teléfono"
              aria-label="Buscar cliente"
              className="h-11 bg-background pl-8 text-sm sm:h-9"
              autoFocus
            />
          </div>
          {actual && actual.items.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded border bg-background">
              {actual.items.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="flex min-h-11 w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted sm:min-h-0"
                  onClick={() =>
                    onSelect({ id: c.id, nombre: c.nombre, telefono: c.telefono ?? "" }, descuentoClientePct(c))
                  }
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium">{c.nombre}</span>
                    <TipoPrecioBadge tipoPrecio={c.tipoPrecio} descuentoPct={c.descuentoPct} className="shrink-0" />
                  </span>
                  <span className="ml-2 shrink-0 text-xs text-muted-foreground">{c.telefono}</span>
                </button>
              ))}
            </div>
          )}
          {actual?.fallo && (
            <AvisoFallo onReintentar={() => setIntento((n) => n + 1)} className="text-xs">
              No pudimos buscar los clientes.
            </AvisoFallo>
          )}
          {actual && !actual.fallo && actual.items.length === 0 && (
            <p role="status" className="text-xs text-muted-foreground">
              No hay clientes con ese dato.
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 w-full bg-background sm:h-9"
            onClick={() => {
              setNuevo(true)
              // Lo buscado suele ser el nombre o el teléfono del cliente nuevo.
              if (q) {
                if (/^[\d\s+()-]+$/.test(q)) setTelefono(q)
                else setNombre(q)
              }
            }}
          >
            <UserPlus className="mr-1.5 h-4 w-4" />
            Cliente nuevo
          </Button>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Nombre"
              aria-label="Nombre del cliente"
              className="h-11 bg-background text-sm sm:h-9"
              autoFocus
            />
            <Input
              value={telefono}
              onChange={(e) => {
                setTelefono(e.target.value)
                setRepetido(null)
              }}
              placeholder="Teléfono"
              aria-label="Teléfono del cliente"
              inputMode="tel"
              className="h-11 bg-background text-sm sm:h-9"
            />
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive-text">
              {error}
            </p>
          )}
          {repetido ? (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-warning-text">
                Ese teléfono ya está en la ficha de {repetido.quienes || "otro cliente"}.
              </p>
              <div className="flex flex-wrap gap-2">
                {repetido.quienes && (
                  <Button
                    type="button"
                    size="sm"
                    className="h-11 flex-1 sm:h-9"
                    onClick={() => volverABuscar(telefono.trim())}
                    disabled={creando}
                  >
                    Usar el que ya está
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-11 flex-1 bg-background sm:h-9"
                  onClick={() => crear(true)}
                  loading={creando}
                >
                  Agregar igual
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-11 flex-1 sm:h-9"
                onClick={() => volverABuscar()}
                disabled={creando}
              >
                Buscar existente
              </Button>
              <Button type="button" size="sm" className="h-11 flex-1 sm:h-9" onClick={() => crear()} loading={creando}>
                Crear y usar
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

"use client"

import { useEffect, useRef, useState } from "react"
import { Search, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { PosCliente } from "./pos-types"

interface ClienteResult {
  id: string
  nombre: string
  telefono: string
}

interface PosClientePendienteProps {
  /** Lo que el cajero ya tipeó en el carrito sin elegir un cliente registrado. */
  cliente: PosCliente
  onSelect: (cliente: PosCliente) => void
}

/**
 * Una venta con saldo pendiente necesita un cliente registrado (la deuda queda
 * en su cuenta). Antes el botón de fiar aparecía gris y había que cerrar el
 * cobro, buscar el cliente en el carrito y volver: acá se busca o se da de
 * alta sin salir del cobro.
 */
export function PosClientePendiente({ cliente, onSelect }: PosClientePendienteProps) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<ClienteResult[]>([])
  const [buscando, setBuscando] = useState(false)
  const [creando, setCreando] = useState(false)
  const [nuevo, setNuevo] = useState(false)
  const [nombre, setNombre] = useState(cliente.nombre)
  const [telefono, setTelefono] = useState(cliente.telefono)
  const [error, setError] = useState<string | null>(null)
  // Una clave por alta: un doble toque en "Crear" devuelve el mismo cliente.
  const idempotencyKey = useRef<string>(crypto.randomUUID())

  useEffect(() => {
    if (!query.trim()) return
    let cancelado = false
    const timer = setTimeout(async () => {
      setBuscando(true)
      try {
        const res = await fetch(`/api/clientes?search=${encodeURIComponent(query)}&limit=6`)
        const data = await res.json()
        const items = data.data ?? (Array.isArray(data) ? data : [])
        if (!cancelado) setResults(items)
      } catch {
        if (!cancelado) setResults([])
      } finally {
        if (!cancelado) setBuscando(false)
      }
    }, 250)
    return () => {
      cancelado = true
      clearTimeout(timer)
    }
  }, [query])

  // Con la búsqueda vacía no se muestran los resultados de la anterior.
  const visibles = query.trim() ? results : []

  const crear = async () => {
    if (!nombre.trim() || !telefono.trim()) {
      setError("Completá nombre y teléfono")
      return
    }
    setCreando(true)
    setError(null)
    try {
      const res = await fetch("/api/clientes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre: nombre.trim(),
          telefono: telefono.trim(),
          idempotencyKey: idempotencyKey.current,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || "No se pudo crear el cliente")
        return
      }
      onSelect({ id: data.id, nombre: data.nombre ?? nombre.trim(), telefono: data.telefono ?? telefono.trim() })
    } catch {
      setError("No se pudo crear el cliente")
    } finally {
      setCreando(false)
    }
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
              placeholder="Buscar cliente por nombre o teléfono..."
              aria-label="Buscar cliente"
              className="h-9 bg-background pl-8 text-sm"
              autoFocus
            />
          </div>
          {visibles.length > 0 && (
            <div className="max-h-40 overflow-y-auto rounded border bg-background">
              {visibles.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => onSelect({ id: c.id, nombre: c.nombre, telefono: c.telefono ?? "" })}
                >
                  <span className="truncate font-medium">{c.nombre}</span>
                  <span className="ml-2 shrink-0 text-xs text-muted-foreground">{c.telefono}</span>
                </button>
              ))}
            </div>
          )}
          {query.trim() && !buscando && results.length === 0 && (
            <p className="text-xs text-muted-foreground">No hay clientes con ese dato.</p>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full bg-background"
            onClick={() => {
              setNuevo(true)
              // Lo buscado suele ser el nombre o el teléfono del cliente nuevo.
              const q = query.trim()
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
              className="h-9 bg-background text-sm"
              autoFocus
            />
            <Input
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
              placeholder="Teléfono"
              aria-label="Teléfono del cliente"
              inputMode="tel"
              className="h-9 bg-background text-sm"
            />
          </div>
          {error && <p role="alert" className="text-xs text-destructive-text">{error}</p>}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="flex-1"
              onClick={() => {
                setNuevo(false)
                setError(null)
              }}
              disabled={creando}
            >
              Buscar existente
            </Button>
            <Button type="button" size="sm" className="flex-1" onClick={crear} loading={creando}>
              Crear y usar
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

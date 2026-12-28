"use client"

import { useState, useEffect, useId, useRef, useCallback } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { CheckCircle, Search, User, UserPlus } from "lucide-react"
import { ClienteForm } from "@/components/clientes/cliente-form"
import { TipoPrecioBadge } from "@/components/clientes/tipo-precio-badge"
import { AroCarga } from "@/components/ui/spinner"
import { leerApi, mensajeDeError } from "@/lib/pedir-api"

interface Cliente {
  id: string
  nombre: string
  email?: string | null
  telefono?: string | null
  tipoCliente?: string | null
  razonSocial?: string | null
  tipoPrecio?: string | null
  descuentoPct?: number | null
}

interface ClienteSelectorProps {
  value: string | null
  onChange: (clienteId: string | null, cliente: Cliente | null) => void
  /** Ficha del cliente cuando el `value` llegó desde afuera (enlace, vehículo): `onChange` no se llama. */
  onHidratado?: (cliente: Cliente) => void
  disabled?: boolean
}

export function ClienteSelector({ value, onChange, onHidratado, disabled }: ClienteSelectorProps) {
  const [search, setSearch] = useState("")
  const [results, setResults] = useState<Cliente[]>([])
  const [loading, setLoading] = useState(false)
  const [errorBusqueda, setErrorBusqueda] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<Cliente | null>(null)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // El `value` quedó en null porque se está escribiendo otro nombre: no hay que borrar el texto.
  const soltadoAlEscribirRef = useRef(false)
  const inputId = useId()
  // La respuesta de la ficha llega después: tiene que usar el callback de ese momento.
  const onHidratadoRef = useRef(onHidratado)
  useEffect(() => { onHidratadoRef.current = onHidratado })

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  // Hidratar el display cuando llega un `value` (id) seteado desde afuera
  // (deep-link ?clienteId=, prefill de turno, edición) y todavía no hay un
  // cliente seleccionado que coincida. Resuelve el nombre por API.
  useEffect(() => {
    const soltadoAlEscribir = soltadoAlEscribirRef.current
    soltadoAlEscribirRef.current = false
    if (!value) {
      setSelected(null)
      if (!soltadoAlEscribir) setSearch("")
      return
    }
    if (selected?.id === value) return
    let cancelled = false
    fetch(`/api/clientes/${value}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (cancelled || !c || c.error) return
        setSelected(c)
        setSearch(c.nombre)
        onHidratadoRef.current?.(c)
      })
      .catch(() => {})
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const doSearch = useCallback(async (q: string) => {
    if (q.length < 2) {
      setResults([])
      return
    }
    setLoading(true)
    setErrorBusqueda(null)
    try {
      const data = await leerApi(`/api/clientes?search=${encodeURIComponent(q)}&pageSize=10`)
      setResults(data.data || (Array.isArray(data) ? data : []))
    } catch (err) {
      setErrorBusqueda(mensajeDeError(err, "No pudimos buscar los clientes."))
    } finally {
      setLoading(false)
    }
  }, [])

  const handleSearchChange = (val: string) => {
    setSearch(val)
    // Escribir otro nombre suelta al elegido: si no, se guardaba a nombre del anterior.
    if ((value || selected) && val.trim() !== selected?.nombre.trim()) {
      soltadoAlEscribirRef.current = true
      setSelected(null)
      onChange(null, null)
    }
    setOpen(true)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => doSearch(val), 300)
  }

  const handleSelect = (cliente: Cliente) => {
    setSelected(cliente)
    setSearch(cliente.nombre)
    setOpen(false)
    onChange(cliente.id, cliente)
  }

  const handleClear = () => {
    setSelected(null)
    setSearch("")
    setResults([])
    onChange(null, null)
  }

  const handleClienteCreated = async (
    cliente?: Cliente,
    opts?: { queuedOffline?: boolean }
  ) => {
    setShowCreateForm(false)
    if (cliente && cliente.id) {
      // Auto-select the newly created client
      setSelected(cliente)
      setSearch(cliente.nombre)
      setResults([])
      setOpen(false)
      onChange(cliente.id, cliente)
      return
    }
    if (opts?.queuedOffline) {
      // El cliente quedó encolado offline: no hay id real todavía, no se puede
      // asignar al formulario actual. El ClienteForm ya mostró el aviso.
      return
    }
    // Fallback defensivo: si no llegó el cliente y no fue offline, refrescar la búsqueda.
    if (search.length >= 2) {
      await doSearch(search)
      setOpen(true)
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <Label htmlFor={inputId} className="text-sm">Cliente</Label>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            id={inputId}
            autoComplete="off"
            placeholder="Buscar cliente por nombre..."
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            onFocus={() => { if (!selected && search.length >= 2) setOpen(true) }}
            disabled={disabled}
            className="pl-9"
          />
          {selected && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground"
            >
              Cambiar
            </button>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => setShowCreateForm(true)}
          disabled={disabled}
          title="Crear nuevo cliente"
          aria-label="Crear nuevo cliente"
        >
          <UserPlus className="h-4 w-4" />
        </Button>
      </div>

      {selected ? (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-success-text">
          <CheckCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">
            Cliente elegido: <strong>{selected.nombre}</strong>
          </span>
        </p>
      ) : !value && !open && search.trim() !== "" ? (
        <p className="mt-1 text-xs text-warning-text">
          Todavía no elegiste un cliente. Tocá uno de la lista o creá uno nuevo.
        </p>
      ) : null}

      {selected?.tipoPrecio === "MAYORISTA" && (
        <div className="mt-1.5">
          <TipoPrecioBadge tipoPrecio={selected.tipoPrecio} descuentoPct={selected.descuentoPct} />
        </div>
      )}

      {open && (search.length >= 2) && (
        <div className="absolute z-50 w-full mt-1 bg-popover border rounded-lg shadow-lg max-h-60 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-4">
              <AroCarga className="h-4 w-4 text-muted-foreground" />
            </div>
          ) : errorBusqueda ? (
            <div role="alert" className="flex items-center justify-between gap-2 px-4 py-3 text-sm">
              <span className="text-destructive-text">{errorBusqueda}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => void doSearch(search)}>
                Reintentar
              </Button>
            </div>
          ) : results.length === 0 ? (
            <div className="py-3 px-4 space-y-2">
              <p className="text-sm text-muted-foreground">No se encontraron clientes</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => {
                  setOpen(false)
                  setShowCreateForm(true)
                }}
              >
                <UserPlus className="mr-2 h-4 w-4" />
                Crear nuevo cliente
              </Button>
            </div>
          ) : (
            <>
              {results.map((cliente) => (
                <button
                  key={cliente.id}
                  type="button"
                  className="w-full text-left px-4 py-2 hover:bg-accent flex items-center gap-2 text-sm"
                  onClick={() => handleSelect(cliente)}
                >
                  <User className="h-4 w-4 text-muted-foreground shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium truncate flex items-center gap-1.5">
                      <span className="truncate">{cliente.nombre}</span>
                      <TipoPrecioBadge tipoPrecio={cliente.tipoPrecio} />
                    </div>
                    {(cliente.email || cliente.telefono) && (
                      <p className="text-xs text-muted-foreground truncate">
                        {cliente.email || cliente.telefono}
                      </p>
                    )}
                  </div>
                </button>
              ))}
              <div className="border-t px-4 py-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full text-muted-foreground"
                  onClick={() => {
                    setOpen(false)
                    setShowCreateForm(true)
                  }}
                >
                  <UserPlus className="mr-2 h-4 w-4" />
                  Crear nuevo cliente
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      <ClienteForm
        open={showCreateForm}
        onClose={() => setShowCreateForm(false)}
        onSuccess={handleClienteCreated}
      />
    </div>
  )
}

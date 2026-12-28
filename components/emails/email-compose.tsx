"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Send, Search, User, X } from "lucide-react"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeApi, leerApi } from "@/lib/pedir-api"

interface Destinatario {
  id: string
  nombre: string
  /** null: cliente sin correo cargado. Se lista igual, para no darlo por inexistente. */
  email: string | null
  tipo: "CLIENTE" | "TECNICO" | "VENDEDOR"
}

export function EmailCompose() {
  const [destinatarios, setDestinatarios] = useState<Destinatario[]>([])
  const [busqueda, setBusqueda] = useState("")
  const [resultados, setResultados] = useState<Destinatario[]>([])
  const [buscando, setBuscando] = useState(false)
  const [showResults, setShowResults] = useState(false)
  /** Alguna de las búsquedas falló: puede faltar gente en la lista. */
  const [busquedaIncompleta, setBusquedaIncompleta] = useState(false)
  const pedidoRef = useRef(0)

  const [destinatarioEmail, setDestinatarioEmail] = useState("")
  const [destinatarioNombre, setDestinatarioNombre] = useState("")
  const [destinatarioTipo, setDestinatarioTipo] = useState<string>("")
  const [destinatarioId, setDestinatarioId] = useState<string>("")
  const [asunto, setAsunto] = useState("")
  const [contenido, setContenido] = useState("")
  const [enviando, setEnviando] = useState(false)
  const [mensaje, setMensaje] = useState<{ tipo: "success" | "error"; texto: string } | null>(null)
  const [modoManual, setModoManual] = useState(false)

  const buscarDestinatarios = useCallback(async (query: string) => {
    if (query.length < 2) {
      setResultados([])
      return
    }

    const pedido = ++pedidoRef.current
    setBuscando(true)
    try {
      const [clientes, tecnicos, vendedores] = await Promise.allSettled([
        leerApi(`/api/clientes?search=${encodeURIComponent(query)}`),
        leerApi(`/api/tecnicos`),
        leerApi(`/api/vendedores`),
      ])
      if (pedido !== pedidoRef.current) return

      const results: Destinatario[] = []

      if (clientes.status === "fulfilled") {
        const lista = Array.isArray(clientes.value) ? clientes.value : clientes.value.clientes || []
        lista
          .filter((c: any) =>
            c.nombre?.toLowerCase().includes(query.toLowerCase()) ||
            c.email?.toLowerCase().includes(query.toLowerCase())
          )
          .forEach((c: any) => {
            results.push({ id: c.id, nombre: c.nombre, email: c.email || null, tipo: "CLIENTE" })
          })
      }

      if (tecnicos.status === "fulfilled") {
        ;(Array.isArray(tecnicos.value) ? tecnicos.value : [])
          .filter((t: any) =>
            t.nombre?.toLowerCase().includes(query.toLowerCase()) ||
            t.email?.toLowerCase().includes(query.toLowerCase())
          )
          .forEach((t: any) => {
            results.push({ id: t.id, nombre: t.nombre, email: t.email, tipo: "TECNICO" })
          })
      }

      if (vendedores.status === "fulfilled") {
        const lista = Array.isArray(vendedores.value)
          ? vendedores.value
          : vendedores.value.data || []
        lista
          .filter((v: any) =>
            v.nombre?.toLowerCase().includes(query.toLowerCase()) ||
            v.email?.toLowerCase().includes(query.toLowerCase())
          )
          .forEach((v: any) => {
            results.push({ id: v.id, nombre: v.nombre, email: v.email, tipo: "VENDEDOR" })
          })
      }

      setResultados(results)
      // Un 403 es falta de permiso para ver a esa gente, no una falla.
      setBusquedaIncompleta(
        [clientes, tecnicos, vendedores].some(
          (r) => r.status === "rejected" && !(r.reason instanceof ErrorDeApi && r.reason.status === 403)
        )
      )
      setShowResults(true)
    } finally {
      if (pedido === pedidoRef.current) setBuscando(false)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      if (busqueda.length >= 2) {
        buscarDestinatarios(busqueda)
      } else {
        setResultados([])
        setShowResults(false)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [busqueda, buscarDestinatarios])

  const seleccionarDestinatario = (d: Destinatario) => {
    if (!d.email) return
    setDestinatarioEmail(d.email)
    setDestinatarioNombre(d.nombre)
    setDestinatarioTipo(d.tipo)
    setDestinatarioId(d.id)
    setBusqueda("")
    setShowResults(false)
    setModoManual(false)
  }

  const limpiarDestinatario = () => {
    setDestinatarioEmail("")
    setDestinatarioNombre("")
    setDestinatarioTipo("")
    setDestinatarioId("")
    setBusqueda("")
    setModoManual(false)
  }

  const handleEnviar = async () => {
    if (!destinatarioEmail || !asunto || !contenido) return

    setEnviando(true)
    setMensaje(null)

    try {
      const res = await fetch("/api/emails/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          destinatarioEmail,
          destinatarioNombre,
          destinatarioTipo: destinatarioTipo || "OTRO",
          destinatarioId: destinatarioId || null,
          asunto,
          contenido,
        }),
      })

      if (res.ok) {
        setMensaje({ tipo: "success", texto: `Email enviado a ${destinatarioNombre || destinatarioEmail}` })
        setAsunto("")
        setContenido("")
        limpiarDestinatario()
      } else {
        const data = await res.json()
        setMensaje({ tipo: "error", texto: data.error || "Error al enviar el email" })
      }
    } catch {
      setMensaje({ tipo: "error", texto: "Error de conexión al enviar el email" })
    } finally {
      setEnviando(false)
    }
  }

  const tipoLabel: Record<string, string> = {
    CLIENTE: "Cliente",
    TECNICO: "Técnico",
    VENDEDOR: "Vendedor",
  }

  const tipoBadgeColor: Record<string, string> = {
    CLIENTE: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
    TECNICO: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400",
    VENDEDOR: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Send className="h-5 w-5" />
          Redactar email
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Destinatario */}
        <div className="space-y-2">
          <Label htmlFor={destinatarioEmail || modoManual ? undefined : "email-buscar"}>Para</Label>
          {destinatarioEmail && !modoManual ? (
            <div className="flex items-center gap-2 p-2 border rounded-md bg-muted/50">
              <User className="h-4 w-4 text-muted-foreground" />
              <span className="font-medium">{destinatarioNombre || destinatarioEmail}</span>
              {destinatarioTipo && destinatarioTipo !== "OTRO" && (
                <span className={`text-xs px-2 py-0.5 rounded-full ${tipoBadgeColor[destinatarioTipo] || ""}`}>
                  {tipoLabel[destinatarioTipo] || destinatarioTipo}
                </span>
              )}
              <span className="text-muted-foreground text-sm">{destinatarioEmail}</span>
              <Button aria-label="Quitar destinatario" variant="ghost" size="sm" className="ml-auto h-6 w-6 p-0" onClick={limpiarDestinatario}>
                <X className="h-3 w-3" />
              </Button>
            </div>
          ) : (
            <div className="relative">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="email-buscar"
                  placeholder="Buscar cliente, técnico o vendedor..."
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  className="pl-9"
                />
                {buscando && (
                  <AroCarga className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                )}
              </div>

              {showResults && resultados.length > 0 && (
                <div className="absolute z-10 w-full mt-1 bg-popover border rounded-md shadow-md max-h-60 overflow-y-auto">
                  {resultados.map((d) => (
                    <button
                      type="button"
                      key={`${d.tipo}-${d.id}`}
                      disabled={!d.email}
                      className="w-full text-left px-3 py-2 hover:bg-accent disabled:hover:bg-transparent flex items-center gap-2 text-sm"
                      onClick={() => seleccionarDestinatario(d)}
                    >
                      <User className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="font-medium truncate">{d.nombre}</span>
                      <span className={`text-xs px-1.5 py-0.5 rounded-full shrink-0 ${tipoBadgeColor[d.tipo]}`}>
                        {tipoLabel[d.tipo]}
                      </span>
                      <span className="text-muted-foreground text-xs truncate ml-auto">{d.email ?? "Sin correo"}</span>
                    </button>
                  ))}
                  {busquedaIncompleta && (
                    <p role="status" className="border-t px-3 py-2 text-xs text-muted-foreground">
                      No pudimos buscar en todos lados. Puede faltar alguien.
                    </p>
                  )}
                </div>
              )}

              {showResults && busqueda.length >= 2 && resultados.length === 0 && !buscando && (
                <div className="absolute z-10 w-full mt-1 bg-popover border rounded-md shadow-md p-3">
                  {busquedaIncompleta ? (
                    <div role="alert" className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
                      No pudimos buscar.
                      <Button variant="outline" size="sm" onClick={() => void buscarDestinatarios(busqueda)}>
                        Reintentar
                      </Button>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground text-center">No se encontraron resultados</p>
                  )}
                  <Button
                    variant="link"
                    size="sm"
                    className="w-full mt-1"
                    onClick={() => {
                      setModoManual(true)
                      setShowResults(false)
                      setBusqueda("")
                    }}
                  >
                    Ingresar email manualmente
                  </Button>
                </div>
              )}
            </div>
          )}

          {modoManual && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="email-manual" className="text-xs">Email</Label>
                <Input
                  id="email-manual"
                  type="email"
                  placeholder="email@ejemplo.com"
                  value={destinatarioEmail}
                  onChange={(e) => setDestinatarioEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="email-manual-nombre" className="text-xs">Nombre (opcional)</Label>
                <Input
                  id="email-manual-nombre"
                  placeholder="Nombre del destinatario"
                  value={destinatarioNombre}
                  onChange={(e) => setDestinatarioNombre(e.target.value)}
                />
              </div>
            </div>
          )}

          {!destinatarioEmail && !modoManual && !busqueda && (
            <Button
              variant="link"
              size="sm"
              className="p-0 h-auto text-xs"
              onClick={() => setModoManual(true)}
            >
              O ingresar email manualmente
            </Button>
          )}
        </div>

        {/* Asunto */}
        <div className="space-y-2">
          <Label htmlFor="asunto">Asunto</Label>
          <Input
            id="asunto"
            placeholder="Asunto del email"
            maxLength={150}
            value={asunto}
            onChange={(e) => setAsunto(e.target.value)}
          />
        </div>

        {/* Contenido */}
        <div className="space-y-2">
          <Label htmlFor="contenido">Mensaje</Label>
          <Textarea
            id="contenido"
            placeholder="Escribí tu mensaje acá..."
            maxLength={10000}
            value={contenido}
            onChange={(e) => setContenido(e.target.value)}
            className="min-h-[200px]"
          />
          <p className="text-xs text-muted-foreground">
            El mensaje se enviará con el formato y branding de tu negocio.
          </p>
        </div>

        {/* Mensaje de estado */}
        {mensaje && (
          <div className={`p-3 rounded-md text-sm ${
            mensaje.tipo === "success"
              ? "bg-green-50 text-green-700 border border-green-200 dark:bg-green-900/20 dark:text-green-400 dark:border-green-800"
              : "bg-red-50 text-red-700 border border-red-200 dark:bg-red-900/20 dark:text-red-400 dark:border-red-800"
          }`}>
            {mensaje.texto}
          </div>
        )}

        {/* Botón enviar */}
        <div className="flex justify-end">
          <Button
            onClick={handleEnviar}
            disabled={!destinatarioEmail || !asunto || !contenido || enviando}
            className="gap-2"
          >
            {enviando ? (
              <AroCarga className="h-4 w-4" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            {enviando ? "Enviando..." : "Enviar email"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

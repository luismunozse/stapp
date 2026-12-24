"use client"

import { useState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import {
  ArrowLeft,
  HelpCircle,
  Send,
  Image as ImageIcon,
  Clock,
  User,
  Headset,
  Paperclip,
  X,
  CheckCheck,
  Check,
} from "lucide-react"
import type { SupportTicketMessage, SupportTicketAttachment } from "@/types"
import { useCurrency } from "@/contexts/currency-context"
import { TICKET_ESTADO, TICKET_PRIORIDAD, TICKET_TIPO } from "@/components/soporte/ticket-config"
import { TextoConEnlaces } from "@/components/soporte/texto-con-enlaces"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { ErrorDeApi, leerApi, mensajeDeError, pedirApi } from "@/lib/pedir-api"

interface TicketData {
  id: string
  tipo: string
  prioridad: string
  asunto: string
  descripcion: string
  estado: string
  createdAt: string
  updatedAt: string
  usuario: { nombre: string; email: string } | null
  mensajes: SupportTicketMessage[]
  adjuntos: SupportTicketAttachment[]
}

const tipoConfig = TICKET_TIPO
const estadoConfig = TICKET_ESTADO
const prioridadConfig = TICKET_PRIORIDAD

export function TicketDetail({ ticketId }: { ticketId: string }) {
  const router = useRouter()
  const { timezone } = useCurrency()
  const [ticket, setTicket] = useState<TicketData | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [newMessage, setNewMessage] = useState("")
  const [sending, setSending] = useState(false)
  const [selectedImages, setSelectedImages] = useState<string[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const fetchTicket = async () => {
    try {
      setTicket(await leerApi(`/api/soporte/${ticketId}`))
      setErrorCarga(null)
    } catch (err) {
      console.error("Error fetching ticket:", err)
      setErrorCarga(err)
    } finally {
      setLoading(false)
    }
  }

  const markAsRead = async () => {
    try {
      await fetch(`/api/soporte/${ticketId}/leido`, { method: "POST" })
    } catch (err) {
      console.error("Error marking as read:", err)
    }
  }

  useEffect(() => {
    fetchTicket()
  }, [ticketId])

  // Marcar mensajes del superadmin como leídos al abrir el chat
  useEffect(() => {
    if (ticket?.mensajes?.some(m => m.autorTipo === "SUPERADMIN" && !m.leidoAt)) {
      markAsRead()
    }
  }, [ticket?.mensajes])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [ticket?.mensajes])

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files) return
    const remaining = 3 - selectedImages.length
    const toProcess = Array.from(files).slice(0, remaining)

    toProcess.forEach((file) => {
      if (!file.type.startsWith("image/")) return
      if (file.size > 5 * 1024 * 1024) return // 5MB max
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setSelectedImages((prev) => [...prev, reader.result as string])
        }
      }
      reader.readAsDataURL(file)
    })
    // Reset input para poder seleccionar el mismo archivo
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  const removeImage = (index: number) => {
    setSelectedImages((prev) => prev.filter((_, i) => i !== index))
  }

  const handleSend = async () => {
    if ((!newMessage.trim() && selectedImages.length === 0) || sending) return
    setSending(true)
    try {
      await pedirApi(
        `/api/soporte/${ticketId}/mensajes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contenido: newMessage || "(imagen adjunta)",
            ...(selectedImages.length > 0 && { imagenes: selectedImages }),
          }),
        },
        "No se pudo enviar el mensaje."
      )
      setNewMessage("")
      setSelectedImages([])
      await fetchTicket()
    } catch (err) {
      toast.error(mensajeDeError(err, "No se pudo enviar el mensaje."))
    } finally {
      setSending(false)
    }
  }

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items
    if (!items) return
    const remaining = 3 - selectedImages.length
    if (remaining <= 0) return

    const imageItems = Array.from(items).filter((item) => item.type.startsWith("image/"))
    if (imageItems.length === 0) return

    e.preventDefault()
    imageItems.slice(0, remaining).forEach((item) => {
      const file = item.getAsFile()
      if (!file || file.size > 5 * 1024 * 1024) return
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setSelectedImages((prev) => [...prev, reader.result as string])
        }
      }
      reader.readAsDataURL(file)
    })
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const formatDateTime = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString("es-AR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
    })
  }

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <AroCarga className="h-6 w-6 text-muted-foreground" />
      </div>
    )
  }

  if (!ticket && !(errorCarga instanceof ErrorDeApi && errorCarga.status === 404)) {
    return <ErrorDeCarga que="el ticket" error={errorCarga} onReintentar={fetchTicket} />
  }

  if (!ticket) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground">Ticket no encontrado</p>
        <Button variant="link" onClick={() => router.push("/soporte")}>
          Volver a soporte
        </Button>
      </div>
    )
  }

  const tipo = tipoConfig[ticket.tipo]
  const estado = estadoConfig[ticket.estado]
  const prioridad = prioridadConfig[ticket.prioridad]
  const TipoIcon = tipo?.icon || HelpCircle
  const isClosed = ticket.estado === "CERRADO"

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <IconButton label="Volver a soporte" variant="ghost" onClick={() => router.push("/soporte")}>
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-bold truncate">{ticket.asunto}</h1>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${tipo?.color || ""}`}>
              <TipoIcon className="h-3 w-3" />
              {tipo?.label}
            </span>
            <span className={`text-xs px-2 py-0.5 rounded-full ${prioridad?.color || ""}`}>
              {prioridad?.label}
            </span>
            <span className={`text-xs px-2 py-0.5 rounded-full ${estado?.color || ""}`}>
              {estado?.label}
            </span>
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {formatDateTime(ticket.createdAt)}
            </span>
          </div>
        </div>
      </div>

      {/* Adjuntos iniciales */}
      {ticket.adjuntos.filter(a => !a.messageId).length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <ImageIcon className="h-4 w-4" />
              Imágenes adjuntas
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex gap-2 flex-wrap">
              {ticket.adjuntos.filter(a => !a.messageId).map((adj) => (
                <a
                  key={adj.id}
                  href={adj.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block"
                >
                  <img
                    src={adj.url}
                    alt={adj.nombreArchivo || "Adjunto"}
                    className="h-24 w-24 object-cover rounded-lg border hover:opacity-80 transition-opacity"
                  />
                </a>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Conversación */}
      <Card className="flex flex-col" style={{ minHeight: "400px" }}>
        <CardHeader className="pb-2 border-b">
          <CardTitle className="text-sm">Conversación</CardTitle>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto p-4 space-y-4" style={{ maxHeight: "500px" }}>
          {ticket.mensajes.map((msg) => {
            const isUser = msg.autorTipo === "USUARIO"
            return (
              <div
                key={msg.id}
                className={`flex ${isUser ? "justify-end" : "justify-start"}`}
              >
                <div className={`max-w-[80%] ${isUser ? "order-1" : ""}`}>
                  <div className={`flex items-center gap-1.5 mb-1 ${isUser ? "justify-end" : ""}`}>
                    {!isUser && <Headset className="h-3 w-3 text-primary" />}
                    {isUser && <User className="h-3 w-3 text-muted-foreground" />}
                    <span className="text-xs font-medium text-muted-foreground">
                      {msg.autorNombre}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(msg.createdAt)}
                    </span>
                  </div>
                  <div
                    className={`rounded-lg px-3 py-2 text-sm ${
                      isUser
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted"
                    }`}
                  >
                    <p className="whitespace-pre-wrap"><TextoConEnlaces texto={msg.contenido} /></p>
                    {/* Adjuntos del mensaje */}
                    {msg.adjuntos && msg.adjuntos.length > 0 && (
                      <div className="flex gap-2 flex-wrap mt-2">
                        {msg.adjuntos.map((adj) => (
                          <a
                            key={adj.id}
                            href={adj.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <img
                              src={adj.url}
                              alt={adj.nombreArchivo || "Adjunto"}
                              className="h-20 w-20 object-cover rounded border border-white/20 hover:opacity-80 transition-opacity"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  {/* Indicador de leído para mensajes del usuario */}
                  {isUser && (
                    <div className={`flex items-center justify-end mt-0.5 gap-0.5`}>
                      {msg.leidoAt ? (
                        <CheckCheck className="h-3.5 w-3.5 text-blue-500" />
                      ) : (
                        <Check className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
          <div ref={messagesEndRef} />
        </CardContent>

        {/* Input de respuesta */}
        {!isClosed ? (
          <div className="border-t p-3 space-y-2">
            {/* Preview de imágenes seleccionadas */}
            {selectedImages.length > 0 && (
              <div className="flex gap-2 flex-wrap">
                {selectedImages.map((img, i) => (
                  <div key={i} className="relative group">
                    <img
                      src={img}
                      alt={`Adjunto ${i + 1}`}
                      className="h-16 w-16 object-cover rounded-lg border"
                    />
                    <button aria-label="Quitar imagen"
                      onClick={() => removeImage(i)}
                      className="no-touch-min absolute -top-2 -right-2 flex h-7 w-7 items-center justify-center rounded-full bg-destructive text-destructive-foreground opacity-0 transition-opacity before:absolute before:-inset-2 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={handleImageSelect}
              />
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0 self-end"
                onClick={() => fileInputRef.current?.click()}
                disabled={sending || selectedImages.length >= 3}
                title="Adjuntar imagen (máx. 3)"
                aria-label="Adjuntar imagen (máx. 3)"
              >
                <Paperclip className="h-4 w-4" />
              </Button>
              <Textarea
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                placeholder="Escribí tu mensaje... (Enter para enviar)"
                aria-label="Tu mensaje"
                rows={2}
                className="resize-none"
              />
              <IconButton
                label="Enviar mensaje"
                variant="default"
                onClick={handleSend}
                loading={sending}
                disabled={(!newMessage.trim() && selectedImages.length === 0)}
                className="shrink-0 self-end"
              >
                <Send className="h-4 w-4" />
              </IconButton>
            </div>
            {ticket.estado === "RESUELTO" && (
              <p className="text-xs text-warning-text mt-1">
                Al enviar un mensaje, el ticket se reabrirá automáticamente
              </p>
            )}
          </div>
        ) : (
          <div className="border-t p-3 text-center">
            <p className="text-sm text-muted-foreground">
              Este ticket está cerrado y no acepta más mensajes
            </p>
          </div>
        )}
      </Card>
    </div>
  )
}

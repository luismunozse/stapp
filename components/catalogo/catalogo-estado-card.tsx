"use client"

import { useEffect, useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Copy, ExternalLink, QrCode, Rocket } from "lucide-react"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { toast } from "sonner"
import QRCode from "qrcode"
import { AroCarga } from "@/components/ui/spinner"

interface CatalogoEstadoCardProps {
  url: string
  slug: string
  titulo: string | null
  activo: boolean
  /** Hay al menos un producto cargado: sin productos no tiene sentido publicar. */
  tieneProductos: boolean
  publicando: boolean
  onPublicar: () => void
}

/** Link de WhatsApp con el mensaje armado: el dueño solo elige a quién mandarlo. */
export function linkWhatsAppCompartir(texto: string): string {
  return `https://wa.me/?text=${encodeURIComponent(texto)}`
}

/**
 * Encabezado del catálogo: dice si está publicado y deja compartirlo en un
 * toque. Antes el link y el QR estaban al fondo de la pestaña de configuración.
 */
export function CatalogoEstadoCard({
  url, slug, titulo, activo, tieneProductos, publicando, onPublicar,
}: CatalogoEstadoCardProps) {
  const [qrAbierto, setQrAbierto] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!qrAbierto || !url) return
    QRCode.toDataURL(url, { width: 512, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(null))
  }, [qrAbierto, url])

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(url)
      toast.success("Link copiado")
    } catch {
      toast.error("No se pudo copiar. Mantené apretado el link para copiarlo.")
    }
  }

  const mensaje = `¡Hola! Mirá ${titulo ? `el catálogo de ${titulo}` : "nuestro catálogo"} y hacé tu pedido desde acá: ${url}`

  if (!activo) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-orange-500" aria-hidden="true" />
            <div>
              <p className="font-medium">Tu catálogo todavía no está publicado</p>
              <p className="text-sm text-muted-foreground">
                {tieneProductos
                  ? "Solo vos lo ves. Publicalo para compartirlo con tus clientes."
                  : "Cargá tus productos y publicalo para compartirlo con tus clientes."}
              </p>
            </div>
          </div>
          <Button onClick={onPublicar} disabled={publicando} className="gap-1.5 shrink-0">
            {publicando ? <AroCarga className="h-4 w-4" /> : <Rocket className="h-4 w-4" />}
            Publicar catálogo
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <>
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-green-500" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-medium">Tu catálogo está publicado</p>
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="block truncate text-sm text-muted-foreground underline-offset-2 hover:underline"
              >
                {url.replace(/^https?:\/\//, "")}
              </a>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button asChild className="col-span-2 gap-1.5 bg-[#128C7E] text-white hover:bg-[#0f7a6e]">
              <a href={linkWhatsAppCompartir(mensaje)} target="_blank" rel="noreferrer">
                <WhatsAppIcon className="h-4 w-4" />
                Compartir por WhatsApp
              </a>
            </Button>
            <Button variant="outline" onClick={copiar} className="gap-1.5">
              <Copy className="h-4 w-4" />
              Copiar link
            </Button>
            <Button variant="outline" onClick={() => setQrAbierto(true)} className="gap-1.5">
              <QrCode className="h-4 w-4" />
              Código QR
            </Button>
            <Button variant="outline" asChild className="col-span-2 gap-1.5 sm:col-span-1">
              <a href={url} target="_blank" rel="noreferrer">
                <ExternalLink className="h-4 w-4" />
                Ver catálogo
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog open={qrAbierto} onOpenChange={setQrAbierto}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Código QR de tu catálogo</DialogTitle>
            <DialogDescription>
              Imprimilo y pegalo en el mostrador o la vidriera: tus clientes lo escanean y ven tus productos.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3">
            {qrDataUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrDataUrl} alt="Código QR del catálogo" className="rounded-md border" width={256} height={256} />
                <Button variant="outline" asChild>
                  <a href={qrDataUrl} download={`catalogo-${slug}.png`}>Descargar QR</a>
                </Button>
              </>
            ) : (
              <div className="flex h-64 w-64 items-center justify-center text-sm text-muted-foreground">
                <AroCarga className="mr-2 h-4 w-4" /> Generando…
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

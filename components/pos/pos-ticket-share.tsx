"use client"

import { useState, useRef, useCallback } from "react"
import html2canvas from "html2canvas"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Share2, Download, Phone } from "lucide-react"
import { useCurrency } from "@/contexts/currency-context"
import {
  buildVentaContext,
  renderVentaMessageCorto,
  type VentaForTemplate,
} from "@/lib/whatsapp/plantillas-venta"
import { generateWhatsAppUrl } from "@/lib/notifications/whatsapp-templates"
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon"
import { cn } from "@/lib/utils"
import { cierreComprobante, type FilaCierre, type VentaParaCierre } from "@/lib/ventas/cierre-comprobante"

interface TicketShareProps {
  /** La venta como la devuelve POST /api/ventas (`formatVenta`). */
  ventaData: Omit<VentaParaCierre, "subtotal" | "descuento"> & {
    id: string
    numeroVenta: number
    clienteNombre: string
    clienteTelefono?: string | null
    items: Array<{
      descripcion: string
      cantidad: number
      precioUnitario: number
      diasGarantia?: number
    }>
    subtotal?: number
    descuento?: number
    organizationName?: string
    garantias?: Array<{ numeroGarantia: string | number; diasValidez: number }>
  }
  plantillaCorta?: string | null
  countryCode?: string | null
  /**
   * URL de WhatsApp para un teléfono tipeado a mano (venta sin teléfono de
   * cliente). Si no viene, el campo de teléfono no se ofrece.
   */
  buildManualWhatsAppUrl?: (phone: string) => string
  className?: string
}

function FilaTicket({ fila, formatPrice }: { fila: FilaCierre; formatPrice: (n: number) => string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "2px" }}>
      <span style={{ color: "#666" }}>{fila.label}:</span>
      <span>{fila.monto < 0 ? `-${formatPrice(-fila.monto)}` : formatPrice(fila.monto)}</span>
    </div>
  )
}

export function PosTicketShare({
  ventaData,
  plantillaCorta,
  countryCode,
  buildManualWhatsAppUrl,
  className,
}: TicketShareProps) {
  const { formatPrice, timezone } = useCurrency()
  const ticketRef = useRef<HTMLDivElement>(null)
  const [generating, setGenerating] = useState(false)
  const [manualPhone, setManualPhone] = useState("")

  const subtotal = ventaData.subtotal ?? ventaData.items.reduce((s, i) => s + i.cantidad * i.precioUnitario, 0)
  const descuento = ventaData.descuento ?? 0
  const cierre = cierreComprobante({ ...ventaData, subtotal, descuento })
  const fecha = new Date().toLocaleString("es-AR", {
    timeZone: timezone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })

  const generateImage = useCallback(async (): Promise<Blob | null> => {
    if (!ticketRef.current) return null
    try {
      const canvas = await html2canvas(ticketRef.current, {
        scale: 2,
        backgroundColor: "#ffffff",
        logging: false,
        useCORS: true,
      })
      return new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), "image/png", 0.95)
      })
    } catch (err) {
      console.error("Error generating ticket image:", err)
      return null
    }
  }, [])

  const handleShareWhatsApp = useCallback(async () => {
    if (!ventaData.clienteTelefono) return
    setGenerating(true)
    try {
      const blob = await generateImage()
      if (!blob) throw new Error("No se pudo generar la imagen")

      const file = new File([blob], `ticket-venta-${ventaData.numeroVenta}.png`, { type: "image/png" })
      const ctx = buildVentaContext(ventaData as VentaForTemplate, formatPrice)
      const mensajeCorto = renderVentaMessageCorto(plantillaCorta, ctx)

      // Try Web Share API (works on mobile, shares directly to WhatsApp)
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          text: mensajeCorto,
          files: [file],
        })
      } else {
        // Fallback: download image + open WhatsApp with text
        const url = URL.createObjectURL(blob)
        const a = document.createElement("a")
        a.href = url
        a.download = file.name
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        URL.revokeObjectURL(url)

        // Open WhatsApp with text message (multi-country via generateWhatsAppUrl)
        const waUrl = generateWhatsAppUrl(ventaData.clienteTelefono, mensajeCorto, countryCode)
        window.open(waUrl, "_blank")
      }
    } catch (err: any) {
      if (err.name !== "AbortError") {
        console.error("Share error:", err)
      }
    } finally {
      setGenerating(false)
    }
  }, [ventaData, formatPrice, generateImage, plantillaCorta, countryCode])

  const handleDownloadImage = useCallback(async () => {
    setGenerating(true)
    try {
      const blob = await generateImage()
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `ticket-venta-${ventaData.numeroVenta}.png`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } finally {
      setGenerating(false)
    }
  }, [ventaData.numeroVenta, generateImage])

  return (
    <>
      {/* Hidden ticket for html2canvas rendering */}
      <div style={{ position: "fixed", left: "-9999px", top: 0 }}>
        <div
          ref={ticketRef}
          style={{
            width: "320px",
            padding: "20px 16px",
            fontFamily: "'Courier New', Courier, monospace",
            fontSize: "13px",
            lineHeight: "1.4",
            color: "#000",
            backgroundColor: "#fff",
          }}
        >
          {/* Header */}
          <div style={{ textAlign: "center", marginBottom: "8px" }}>
            <div style={{ fontSize: "18px", fontWeight: "bold", marginBottom: "2px" }}>
              {ventaData.organizationName || "Servicio Técnico"}
            </div>
          </div>

          <div style={{ borderTop: "2px solid #000", margin: "6px 0" }} />

          {/* Venta number */}
          <div style={{ textAlign: "center", marginBottom: "8px" }}>
            <div style={{ fontSize: "20px", fontWeight: "bold" }}>
              VENTA #{String(ventaData.numeroVenta).padStart(4, "0")}
            </div>
            <div style={{ fontSize: "11px", color: "#555" }}>{fecha}</div>
          </div>

          <div style={{ borderTop: "1px dashed #999", margin: "6px 0" }} />

          {/* Cliente */}
          <div style={{ marginBottom: "6px" }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span style={{ color: "#666", fontSize: "11px" }}>Cliente:</span>
              <span style={{ fontWeight: "bold", fontSize: "12px" }}>{ventaData.clienteNombre || "Consumidor Final"}</span>
            </div>
            {ventaData.clienteTelefono && (
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "#666", fontSize: "11px" }}>Tel:</span>
                <span style={{ fontSize: "12px" }}>{ventaData.clienteTelefono}</span>
              </div>
            )}
          </div>

          <div style={{ borderTop: "1px dashed #999", margin: "6px 0" }} />

          {/* Items */}
          {ventaData.items.map((item, i) => (
            <div key={i} style={{ marginBottom: "6px" }}>
              <div style={{ fontWeight: "bold", fontSize: "12px" }}>{item.descripcion}</div>
              <div style={{ display: "flex", justifyContent: "space-between", color: "#555", fontSize: "12px" }}>
                <span>&nbsp;&nbsp;{item.cantidad} x {formatPrice(item.precioUnitario)}</span>
                <span style={{ fontWeight: "bold", color: "#000" }}>{formatPrice(item.cantidad * item.precioUnitario)}</span>
              </div>
              {item.diasGarantia && item.diasGarantia > 0 && (
                <div style={{ fontSize: "10px", color: "#888" }}>&nbsp;&nbsp;Garantía: {item.diasGarantia} días</div>
              )}
            </div>
          ))}

          <div style={{ borderTop: "2px solid #000", margin: "8px 0" }} />

          {/* Totales */}
          {cierre.sumas.map((fila) => (
            <FilaTicket key={fila.label} fila={fila} formatPrice={formatPrice} />
          ))}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "18px",
              fontWeight: "bold",
              padding: "6px 0",
              borderTop: "1px solid #ccc",
              marginTop: "4px",
            }}
          >
            <span>TOTAL:</span>
            <span>{formatPrice(ventaData.total)}</span>
          </div>
          {cierre.ivaIncluido.map((fila) => (
            <FilaTicket key={fila.label} fila={fila} formatPrice={formatPrice} />
          ))}

          <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", fontSize: "12px" }}>
            <span style={{ color: "#666" }}>Pago:</span>
            <span style={{ fontWeight: "bold" }}>{cierre.pago}</span>
          </div>
          {cierre.pagos.map((fila, i) => (
            <FilaTicket key={i} fila={fila} formatPrice={formatPrice} />
          ))}
          {cierre.saldo !== null && (
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold" }}>
              <span>Saldo pendiente:</span>
              <span>{formatPrice(cierre.saldo)}</span>
            </div>
          )}

          {/* Garantías */}
          {ventaData.garantias && ventaData.garantias.length > 0 && (
            <>
              <div style={{ borderTop: "1px dashed #999", margin: "8px 0" }} />
              <div style={{ fontSize: "10px", color: "#666", textAlign: "center" }}>
                {ventaData.garantias.length === 1
                  ? "1 certificado de garantía"
                  : `${ventaData.garantias.length} certificados de garantía`}
              </div>
            </>
          )}

          <div style={{ borderTop: "2px solid #000", margin: "8px 0" }} />

          {/* Footer */}
          <div style={{ textAlign: "center", fontSize: "12px" }}>
            <div style={{ fontWeight: "bold", marginBottom: "2px" }}>¡Gracias por tu compra!</div>
            <div style={{ color: "#888", fontSize: "10px" }}>Conservá este ticket como comprobante</div>
          </div>
        </div>
      </div>

      {/* Enviar: WhatsApp (imagen del ticket) + descarga, agrupados en un menú */}
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" className={cn("h-11", className)} loading={generating}>
            <Share2 className="mr-2 h-4 w-4" />
            Enviar
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] space-y-2 p-2">
          {ventaData.clienteTelefono ? (
            <Button
              variant="ghost"
              className="h-11 w-full justify-start px-3 text-success-text"
              onClick={handleShareWhatsApp}
              disabled={generating}
            >
              <WhatsAppIcon className="mr-2 h-4 w-4" />
              WhatsApp al cliente
            </Button>
          ) : (
            buildManualWhatsAppUrl && (
              <div className="space-y-2 px-1 pt-1">
                <div className="relative">
                  <Phone className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="tel"
                    value={manualPhone}
                    onChange={(e) => setManualPhone(e.target.value)}
                    placeholder="Teléfono para WhatsApp"
                    aria-label="Teléfono para WhatsApp"
                    className="h-11 pl-8 text-sm"
                  />
                </div>
                <Button
                  variant="outline"
                  className="h-11 w-full text-success-text"
                  disabled={!manualPhone.trim()}
                  onClick={() => {
                    const phone = manualPhone.trim()
                    if (!phone) return
                    window.open(buildManualWhatsAppUrl(phone), "_blank")
                  }}
                >
                  <WhatsAppIcon className="mr-2 h-4 w-4" />
                  Enviar por WhatsApp
                </Button>
              </div>
            )
          )}
          <Button
            variant="ghost"
            className="h-11 w-full justify-start px-3"
            onClick={handleDownloadImage}
            disabled={generating}
          >
            <Download className="mr-2 h-4 w-4" />
            Descargar imagen
          </Button>
        </PopoverContent>
      </Popover>
    </>
  )
}

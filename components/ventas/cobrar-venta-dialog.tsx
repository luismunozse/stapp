"use client"

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { VentaPagoForm } from "@/components/ventas/venta-pago-form"

export interface VentaACobrar {
  id: string
  numeroVenta: number
  total: number
  montoAbonado: number
  saldoPendiente: number
  clienteId: string | null
}

interface CobrarVentaDialogProps {
  venta: VentaACobrar | null
  onClose: () => void
  onCobrado: () => void
}

/** Registrar el cobro de una venta desde la lista, sin entrar al detalle. */
export function CobrarVentaDialog({ venta, onClose, onCobrado }: CobrarVentaDialogProps) {
  return (
    <Dialog open={!!venta} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent
        // El formulario ya trae su botón de cerrar: se oculta el del diálogo
        // (su último hijo) para no mostrar dos cruces.
        className="border-0 bg-transparent p-0 shadow-none sm:max-w-xl [&>button:last-child]:hidden">
        <DialogTitle className="sr-only">
          {venta ? `Cobrar la venta V${String(venta.numeroVenta).padStart(4, "0")}` : "Cobrar venta"}
        </DialogTitle>
        {venta && (
          <VentaPagoForm
            ventaId={venta.id}
            total={venta.total}
            montoAbonado={venta.montoAbonado}
            pendiente={venta.saldoPendiente}
            clienteId={venta.clienteId}
            onClose={onClose}
            onSuccess={onCobrado}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

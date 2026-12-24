"use client"

import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { formatCurrencyValue } from "@/lib/currency"
import type { TipoComprobante } from "@/lib/facturacion/types"

interface ConfirmarEmisionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Letra que va a salir; null si la pantalla no la sabe. */
  tipo: TipoComprobante | null
  clienteNombre: string | null
  total: number
  onConfirm: () => void
}

/** Emitir saca un CAE y solo se deshace con una nota de crédito: se confirma antes, siempre con este diálogo. */
export function ConfirmarEmisionDialog({
  open,
  onOpenChange,
  tipo,
  clienteNombre,
  total,
  onConfirm,
}: ConfirmarEmisionDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="¿Emitir la factura electrónica?"
      description="Una vez emitida, la factura solo se puede anular con una nota de crédito."
      confirmText="Emitir factura"
      cancelText="Cancelar"
      variant="warning"
      onConfirm={onConfirm}
    >
      <ResumenEmision tipo={tipo} clienteNombre={clienteNombre} total={total} />
    </ConfirmDialog>
  )
}

/**
 * Lo que se va a facturar, tal como lo arma el servidor: el receptor siempre es
 * consumidor final (sin CUIT ni DNI) y la letra sale de la condición fiscal del
 * emisor (Monotributo emite C; Responsable Inscripto, B). El listado trae esa
 * letra (`tipoEmision`); si no vino, se explica la regla en vez de adivinarla.
 */
function ResumenEmision({
  tipo,
  clienteNombre,
  total,
}: {
  tipo: TipoComprobante | null
  clienteNombre: string | null
  total: number
}) {
  const nombre = clienteNombre?.trim()
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-md border bg-muted/30 p-3 text-sm">
      <dt className="text-muted-foreground">Comprobante</dt>
      <dd>
        {tipo
          ? `Factura ${tipo}`
          : "Factura B o C: la elige el sistema según tu condición frente al IVA (Monotributo emite C)."}
      </dd>
      <dt className="text-muted-foreground">Receptor</dt>
      <dd>{nombre ? `${nombre} (consumidor final, sin CUIT ni DNI)` : "Consumidor final"}</dd>
      <dt className="text-muted-foreground">Total</dt>
      <dd className="font-medium">{formatCurrencyValue(total, "ARS")}</dd>
    </dl>
  )
}

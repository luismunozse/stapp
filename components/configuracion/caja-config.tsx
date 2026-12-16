"use client"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"

interface CajaConfigProps {
  exigeCajaAbierta: boolean
  onChange: (exigeCajaAbierta: boolean) => void
  allowEdit: boolean
}

/**
 * Exigir caja abierta para vender y cobrar (migración 450).
 * Controlado: lo guarda la barra de guardado de Configuración, contra
 * /api/configuracion/caja.
 */
export function CajaConfig({ exigeCajaAbierta, onChange, allowEdit }: CajaConfigProps) {
  return (
    <Card>
      <CardHeader className="p-4 sm:p-6">
        <CardTitle className="text-base sm:text-lg">Caja y punto de venta</CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          Qué pasa cuando alguien quiere vender o cobrar con la caja cerrada.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 sm:p-6 pt-0">
        <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="posExigeCajaAbierta" className="text-sm font-medium">
              Exigir caja abierta para vender y cobrar
            </Label>
            <p className="text-xs text-muted-foreground">
              Si está activo, hasta abrir la caja de la sucursal no se puede vender en el punto de venta, cobrar
              órdenes, remitos o ventas pendientes, registrar señas ni depósitos a cuenta corriente. Si está apagado,
              se puede igual, pero esa plata no entra en el arqueo de ninguna caja.
            </p>
          </div>
          <Switch
            id="posExigeCajaAbierta"
            checked={exigeCajaAbierta}
            onCheckedChange={onChange}
            disabled={!allowEdit}
            className="mt-1"
          />
        </div>
      </CardContent>
    </Card>
  )
}

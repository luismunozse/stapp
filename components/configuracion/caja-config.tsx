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
 * Exigir caja abierta para vender en el punto de venta (migración 450).
 * Controlado: lo guarda la barra de guardado de Configuración, contra
 * /api/configuracion/caja.
 */
export function CajaConfig({ exigeCajaAbierta, onChange, allowEdit }: CajaConfigProps) {
  return (
    <Card>
      <CardHeader className="p-4 sm:p-6">
        <CardTitle className="text-base sm:text-lg">Caja y punto de venta</CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          Qué pasa cuando alguien quiere vender con la caja cerrada.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 sm:p-6 pt-0">
        <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="posExigeCajaAbierta" className="text-sm font-medium">
              Exigir caja abierta para vender
            </Label>
            <p className="text-xs text-muted-foreground">
              Si está activo, no se puede cobrar en el punto de venta hasta abrir la caja de la sucursal. Si está
              apagado, se puede vender igual, pero esas ventas no entran en el arqueo de ninguna caja.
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

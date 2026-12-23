"use client"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"

interface IngresosConfigProps {
  soloServicios: boolean
  onChange: (soloServicios: boolean) => void
  allowEdit: boolean
}

/**
 * Contar como ingreso solo los servicios (migración 457).
 * Controlado: lo guarda la barra de guardado de Configuración, contra
 * /api/configuracion/ingresos.
 */
export function IngresosConfig({ soloServicios, onChange, allowEdit }: IngresosConfigProps) {
  return (
    <Card>
      <CardHeader className="p-4 sm:p-6">
        <CardTitle className="text-base sm:text-lg">Resumen de ingresos</CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          Qué número ves primero en Finanzas, en la pestaña Ingresos.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 sm:p-6 pt-0">
        <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="ingresosSoloServicios" className="text-sm font-medium">
              Contar como ingreso solo los servicios
            </Label>
            <p className="text-xs text-muted-foreground">
              Para talleres que cobran repuestos que no son ganancia propia. Si está activo, el número principal es la
              mano de obra, y la ganancia en repuestos se muestra en un número separado. La caja no cambia: ahí sigue
              entrando todo lo que cobrás.
            </p>
            <p className="text-xs text-muted-foreground">
              En las órdenes, lo que no esté cargado como repuesto se cuenta como mano de obra. Si cobrás repuestos sin
              cargarlos en la orden, también suman ahí.
            </p>
          </div>
          <Switch
            id="ingresosSoloServicios"
            checked={soloServicios}
            onCheckedChange={onChange}
            disabled={!allowEdit}
            className="mt-1"
          />
        </div>
      </CardContent>
    </Card>
  )
}

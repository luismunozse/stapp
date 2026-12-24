"use client"

import { useState, useCallback } from "react"
import useSWR from "swr"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Wallet,
  AlertTriangle,
  Info,
  Download,
} from "lucide-react"
import { StatCard } from "@/components/dashboard/stat-card"
import { useCurrency } from "@/contexts/currency-context"
import { StatusBanner } from "@/components/ui/status-banner"
import { useModal } from "@/contexts/modal-context"
import { FINANZAS_CONCEPTS } from "@/lib/finanzas-theme"
import { calcularCambio, etiquetaRango, rangoDeComparacion } from "@/components/finanzas/comparacion-periodo"
import { todayInTimeZone } from "@/lib/timezone"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import { AroCarga } from "@/components/ui/spinner"
import { STAppSpinner } from "@/components/shared/stapp-spinner"

interface EstadoResultadosData {
  periodo: { desde: string; hasta: string }
  ingresos: { ventas: number; servicios: number; serviciosAdelantos?: number; otros: number; total: number }
  costos: { productos: number; repuestos: number; merma?: number; mermaPorTipo?: Record<string, number>; total: number }
  devoluciones?: { ventas: number; costoDevueltoAStock: number }
  gananciaBruta: number
  margenBruto: number
  costosFinancieros?: { ventas: number; servicios: number; total: number }
  comisiones?: { tecnicos: number; vendedores: number; total: number }
  gastos: {
    fijos: number
    variables: number
    total: number
    porCategoria: Array<{
      id: string
      nombre: string
      tipo: string
      color: string | null
      monto: number
      porcentaje: number
    }>
  }
  gananciaNeta: number
  margenNeto: number
  meta: {
    ventasCount: number
    ordenesCount: number
    itemsConCostoConocido: number
    itemsSinCostoConocido: number
    gastosNoComputables: number
  }
}

function avisoSinCosto(n: number) {
  return n === 1
    ? "Vendiste 1 producto sin el costo cargado. Como no sabemos cuánto te costó, no lo restamos: la ganancia real puede ser menor que la que ves."
    : `Vendiste ${n} productos sin el costo cargado. Como no sabemos cuánto te costaron, no los restamos: la ganancia real puede ser menor que la que ves.`
}

interface EstadoResultadosProps {
  desde: string
  hasta: string
}

export function EstadoResultados({ desde, hasta }: EstadoResultadosProps) {
  const { formatPrice, timezone } = useCurrency()
  const { showError } = useModal()
  const [exporting, setExporting] = useState(false)

  const { data, isLoading, error, mutate } = useSWR<EstadoResultadosData>(
    `/api/reportes/estado-resultados?desde=${desde}&hasta=${hasta}`,
    leerApi,
    { revalidateOnFocus: false }
  )

  const hoy = todayInTimeZone(timezone)
  const prev = rangoDeComparacion({ desde, hasta }, hoy)
  const { data: dataPrev } = useSWR<EstadoResultadosData>(
    prev && `/api/reportes/estado-resultados?desde=${prev.desde}&hasta=${prev.hasta}`,
    leerApi,
    { revalidateOnFocus: false }
  )
  const comparacion = prev ? etiquetaRango(prev, hoy) : ""

  const handleExportPDF = useCallback(async () => {
    if (!data) return
    setExporting(true)
    try {
      const { default: jsPDF } = await import("jspdf")
      const autoTable = (await import("jspdf-autotable")).default

      const doc = new jsPDF()
      // La letra estándar del PDF no tiene estos símbolos y salían como basura.
      const fmt = (n: number) => formatPrice(n).replace("₲", "Gs. ").replace("₡", "CRC ")

      const fechaTexto = `${new Date(desde + "T00:00:00").toLocaleDateString("es-AR", { timeZone: timezone })} – ${new Date(
        hasta + "T00:00:00"
      ).toLocaleDateString("es-AR", { timeZone: timezone })}`

      // Encabezado
      doc.setFontSize(16)
      doc.text("Estado de resultados", 14, 18)
      doc.setFontSize(10)
      doc.setTextColor(120)
      doc.text(`Período: ${fechaTexto}`, 14, 25)
      doc.setTextColor(0)

      // Tabla principal
      autoTable(doc, {
        startY: 32,
        head: [["Concepto", "Monto"]],
        body: [
          ["Ventas de productos", fmt(data.ingresos.ventas)],
          ["Servicios (órdenes)", fmt(data.ingresos.servicios)],
          ["Otros ingresos", fmt(data.ingresos.otros)],
          [{ content: "Total ingresos", styles: { fontStyle: "bold" } }, { content: fmt(data.ingresos.total), styles: { fontStyle: "bold" } }],
          ["Costo de productos vendidos", `-${fmt(data.costos.productos)}`],
          ["Costo de repuestos", `-${fmt(data.costos.repuestos)}`],
          ...((data.costos.merma ?? 0) > 0 ? [["Mermas / ajustes", `-${fmt(data.costos.merma!)}`]] : []),
          [{ content: "Total costos", styles: { fontStyle: "bold" } }, { content: `-${fmt(data.costos.total)}`, styles: { fontStyle: "bold" } }],
          [
            { content: "GANANCIA BRUTA", styles: { fontStyle: "bold", fillColor: [220, 252, 231] } },
            { content: `${fmt(data.gananciaBruta)}  (${data.margenBruto}%)`, styles: { fontStyle: "bold", fillColor: [220, 252, 231] } },
          ],
          ["Gastos fijos", `-${fmt(data.gastos.fijos)}`],
          ["Gastos variables", `-${fmt(data.gastos.variables)}`],
          [{ content: "Total gastos operativos", styles: { fontStyle: "bold" } }, { content: `-${fmt(data.gastos.total)}`, styles: { fontStyle: "bold" } }],
          ...(data.costosFinancieros && data.costosFinancieros.total > 0 ? [
            ["Costo terminales (cuotas)", `-${fmt(data.costosFinancieros.total)}`],
          ] : []),
          ...(data.comisiones && data.comisiones.total > 0 ? [
            ...(data.comisiones.tecnicos > 0 ? [["Comisión técnicos", `-${fmt(data.comisiones.tecnicos)}`]] : []),
            ...(data.comisiones.vendedores > 0 ? [["Comisión vendedores", `-${fmt(data.comisiones.vendedores)}`]] : []),
          ] : []),
          [
            {
              content: "GANANCIA NETA",
              styles: {
                fontStyle: "bold",
                fillColor: data.gananciaNeta >= 0 ? [187, 247, 208] : [254, 202, 202],
              },
            },
            {
              content: `${fmt(data.gananciaNeta)}  (${data.margenNeto}%)`,
              styles: {
                fontStyle: "bold",
                fillColor: data.gananciaNeta >= 0 ? [187, 247, 208] : [254, 202, 202],
              },
            },
          ],
        ],
        theme: "grid",
        headStyles: { fillColor: [51, 65, 85] },
        columnStyles: { 1: { halign: "right" } },
      })

      // Tabla de gastos por categoría
      if (data.gastos.porCategoria.length > 0) {
        autoTable(doc, {
          startY: (doc as any).lastAutoTable.finalY + 8,
          head: [["Categoría de gasto", "Monto", "% del total"]],
          body: data.gastos.porCategoria.map((c) => [
            c.nombre,
            fmt(c.monto),
            `${c.porcentaje}%`,
          ]),
          theme: "striped",
          headStyles: { fillColor: [51, 65, 85] },
          columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } },
        })
      }

      // Avisos
      if (data.meta.itemsSinCostoConocido > 0) {
        const y = (doc as any).lastAutoTable.finalY + 8
        doc.setFontSize(9)
        doc.setTextColor(180, 83, 9)
        doc.text(
          doc.splitTextToSize(`* ${avisoSinCosto(data.meta.itemsSinCostoConocido)}`, 180),
          14,
          y
        )
      }

      doc.save(`estado-resultados-${desde}_${hasta}.pdf`)
    } catch (err) {
      console.error("Error exportando PDF:", err)
      await showError("Error al generar el PDF")
    } finally {
      setExporting(false)
    }
  }, [data, desde, hasta, formatPrice, timezone, showError])

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Toolbar: exportar (el período se controla desde el selector global) */}
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={handleExportPDF}
          disabled={exporting || !data}
        >
          {exporting ? (
            <AroCarga className="h-4 w-4 mr-1" />
          ) : (
            <Download className="h-4 w-4 mr-1" />
          )}
          Exportar PDF
        </Button>
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-12">
          <STAppSpinner />
        </div>
      )}

      {!!error && (
        <ErrorDeCarga
          que="el estado de resultados"
          error={error}
          conDatos={!!data}
          onReintentar={() => mutate()}
        />
      )}

      {data && !isLoading && (
        <>
          {/* Tarjetas resumen */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-4">
            <StatCard
              icon={TrendingUp}
              title="Ingresos"
              value={formatPrice(data.ingresos.total)}
              tone={FINANZAS_CONCEPTS.ingresos.tone}
              change={calcularCambio(data.ingresos.total, dataPrev?.ingresos.total, comparacion)}
            />
            <StatCard
              icon={DollarSign}
              title="Ganancia bruta"
              value={formatPrice(data.gananciaBruta)}
              description={`Margen ${data.margenBruto}%`}
              tone={FINANZAS_CONCEPTS.ganancia.tone}
              change={calcularCambio(data.gananciaBruta, dataPrev?.gananciaBruta, comparacion)}
            />
            <StatCard
              icon={TrendingDown}
              title="Gastos operativos"
              value={formatPrice(data.gastos.total)}
              tone={FINANZAS_CONCEPTS.gastos.tone}
              change={calcularCambio(data.gastos.total, dataPrev?.gastos.total, comparacion, { buenoSiBaja: true })}
            />
            <StatCard
              icon={Wallet}
              title="Ganancia neta"
              value={formatPrice(data.gananciaNeta)}
              description={`Margen ${data.margenNeto}%`}
              tone={data.gananciaNeta >= 0 ? "success" : "danger"}
              urgent
              change={calcularCambio(data.gananciaNeta, dataPrev?.gananciaNeta, comparacion)}
            />
          </div>

          {/* Desglose P&L a ancho completo. El detalle de gastos por
              categoría vive en la pestaña Gastos (evita duplicación). */}
          <div className="max-w-3xl">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Estado de resultados</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <Row label="Ventas de productos" value={formatPrice(data.ingresos.ventas)} />
                {(data.devoluciones?.ventas ?? 0) > 0 && (
                  <p className="pl-2 text-xs text-muted-foreground">
                    Neto de {formatPrice(data.devoluciones!.ventas)} en devoluciones del período
                  </p>
                )}
                <Row label="Servicios (órdenes)" value={formatPrice(data.ingresos.servicios)} />
                {(data.ingresos.serviciosAdelantos ?? 0) > 0 && (
                  <div className="text-xs text-muted-foreground pl-3 -mt-1">
                    Incluye {formatPrice(data.ingresos.serviciosAdelantos!)} de cobros adelantados (órdenes abiertas)
                  </div>
                )}
                <Row label="Otros ingresos" value={formatPrice(data.ingresos.otros)} />
                <Row label="Total ingresos" value={formatPrice(data.ingresos.total)} bold />
                <Divider />
                <Row label="Costo de productos vendidos" value={`-${formatPrice(data.costos.productos)}`} muted />
                <Row label="Costo de repuestos" value={`-${formatPrice(data.costos.repuestos)}`} muted />
                {(data.costos.merma ?? 0) > 0 && (
                  <Row label="Mermas / ajustes inventario" value={`-${formatPrice(data.costos.merma!)}`} muted />
                )}
                <Row label="Total costos" value={`-${formatPrice(data.costos.total)}`} bold muted />
                <Divider />
                <Row label="GANANCIA BRUTA" value={formatPrice(data.gananciaBruta)} bold highlight />
                <div className="text-xs text-muted-foreground pl-1">Margen bruto: {data.margenBruto}%</div>
                <Divider />
                <Row label="Gastos fijos" value={`-${formatPrice(data.gastos.fijos)}`} muted />
                <Row label="Gastos variables" value={`-${formatPrice(data.gastos.variables)}`} muted />
                <Row label="Total gastos" value={`-${formatPrice(data.gastos.total)}`} bold muted />
                {data.costosFinancieros && data.costosFinancieros.total > 0 && (
                  <>
                    <Divider />
                    <Row label="Costo terminales (ventas)" value={`-${formatPrice(data.costosFinancieros.ventas)}`} muted />
                    {data.costosFinancieros.servicios > 0 && (
                      <Row label="Costo terminales (servicios)" value={`-${formatPrice(data.costosFinancieros.servicios)}`} muted />
                    )}
                    <Row label="Total costos financieros" value={`-${formatPrice(data.costosFinancieros.total)}`} bold muted />
                  </>
                )}
                {data.comisiones && data.comisiones.total > 0 && (
                  <>
                    <Divider />
                    {data.comisiones.tecnicos > 0 && (
                      <Row label="Comisión técnicos" value={`-${formatPrice(data.comisiones.tecnicos)}`} muted />
                    )}
                    {data.comisiones.vendedores > 0 && (
                      <Row label="Comisión vendedores" value={`-${formatPrice(data.comisiones.vendedores)}`} muted />
                    )}
                    <Row label="Total comisiones" value={`-${formatPrice(data.comisiones.total)}`} bold muted />
                  </>
                )}
                <Divider />
                <Row
                  label="GANANCIA NETA"
                  value={formatPrice(data.gananciaNeta)}
                  bold
                  highlight
                  positive={data.gananciaNeta >= 0}
                />
                <div className="text-xs text-muted-foreground pl-1">Margen neto: {data.margenNeto}%</div>
              </CardContent>
            </Card>
          </div>

          {(data.ingresos.serviciosAdelantos ?? 0) > 0 && (
            <StatusBanner tone="info" icon={Info}>
              Los ingresos de este estado incluyen{" "}
              <strong>{formatPrice(data.ingresos.serviciosAdelantos!)}</strong> de cobros adelantados
              de órdenes aún abiertas. Por eso el total puede diferir del de la pestaña{" "}
              <strong>Ingresos</strong>, que cuenta solo servicios ya facturados/cobrados y ventas
              del período.
            </StatusBanner>
          )}

          {(data.meta.itemsSinCostoConocido > 0 || data.meta.gastosNoComputables > 0) && (
            <div className="space-y-2">
              {data.meta.itemsSinCostoConocido > 0 && (
                <StatusBanner tone="warning" icon={AlertTriangle}>
                  {avisoSinCosto(data.meta.itemsSinCostoConocido)}
                </StatusBanner>
              )}
              {data.meta.gastosNoComputables > 0 && (
                <StatusBanner tone="info" icon={Info}>
                  Se excluyeron {formatPrice(data.meta.gastosNoComputables)} en movimientos
                  marcados como "no afecta resultado" (retiros de socio, transferencias internas,
                  etc.).
                </StatusBanner>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Row({
  label,
  value,
  bold,
  muted,
  highlight,
  positive,
}: {
  label: string
  value: string
  bold?: boolean
  muted?: boolean
  highlight?: boolean
  positive?: boolean
}) {
  return (
    <div
      className={`flex items-center justify-between py-1 ${
        bold ? "font-semibold" : ""
      } ${highlight ? "text-base" : ""}`}
    >
      <span className={muted ? "text-muted-foreground" : ""}>{label}</span>
      <span
        className={
          highlight
            ? positive === false
              ? "text-destructive-text"
              : "text-success-text"
            : muted
            ? "text-muted-foreground"
            : ""
        }
      >
        {value}
      </span>
    </div>
  )
}

function Divider() {
  return <div className="border-t my-1" />
}

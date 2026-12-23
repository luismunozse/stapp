"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import useSWR from "swr"
import { AlertTriangle, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { SectionHeader } from "@/components/ui/section-header"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBanner } from "@/components/ui/status-banner"
import { FechasRango, SelectorPeriodo, rangoTexto } from "@/components/ventas/selector-periodo"
import { useCurrency } from "@/contexts/currency-context"
import { CAUSA_RECLAMO_INFO, esCausaReclamo } from "@/lib/garantias/cobertura"
import type { CostoReclamo, FilaDesglose, RespuestaCostos } from "@/lib/garantias/costos"
import { RESOLUCION_INFO } from "@/lib/garantias/resolucion"
import { ESTADO_RMA_INFO } from "@/lib/garantias/rma"
import type { PeriodoResumen } from "@/lib/ventas/periodo-resumen"
import { ReclamoProveedorDialog } from "./reclamo-proveedor-dialog"

const fetcher = async (url: string): Promise<RespuestaCostos> => {
  const res = await fetch(url)
  if (!res.ok) throw new Error("costos")
  return res.json()
}

const porcentajeTexto = (n: number | null) =>
  n === null ? "Sin ingresos" : `${n.toLocaleString("es-AR", { maximumFractionDigits: n < 10 ? 1 : 0 })}%`

type ConReferencia = { ordenId: string | null; ordenNumero: string | null; ventaId: string | null; ventaNumero: string | null }

function referencia(r: ConReferencia): { href: string; texto: string } | null {
  if (r.ordenId) return { href: `/ordenes/${r.ordenId}`, texto: `Orden ${r.ordenNumero ?? ""}`.trim() }
  if (r.ventaId) return { href: `/ventas/${r.ventaId}`, texto: `Venta #${r.ventaNumero ?? ""}` }
  return null
}

function Referencia({ r }: { r: ConReferencia }) {
  const ref = referencia(r)
  if (!ref) return null
  return (
    <Link href={ref.href} className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline">
      {ref.texto}
    </Link>
  )
}

function Cifra({ titulo, valor, ayuda }: { titulo: string; valor: string; ayuda?: string }) {
  return (
    <Card>
      <CardContent className="p-3 sm:p-4">
        <p className="text-xs text-muted-foreground">{titulo}</p>
        <p className="text-lg font-semibold tabular-nums sm:text-xl">{valor}</p>
        {ayuda ? <p className="text-xs text-muted-foreground">{ayuda}</p> : null}
      </CardContent>
    </Card>
  )
}

function Desglose({ titulo, filas }: { titulo: string; filas: FilaDesglose[] }) {
  const { formatPrice } = useCurrency()
  return (
    <Card>
      <CardContent className="space-y-2 p-3 sm:p-4">
        <h3 className="text-sm font-medium">{titulo}</h3>
        <ul className="space-y-1.5 text-sm">
          {filas.map((f) => (
            <li key={f.clave} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                {f.etiqueta} <span className="text-xs text-muted-foreground">({f.cantidad})</span>
              </span>
              <span className="tabular-nums">{formatPrice(f.costo)}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** De dónde sale el costo de un reclamo, en una línea. */
function DetalleCosto({ r }: { r: CostoReclamo }) {
  const { formatPrice } = useCurrency()
  if (r.sinDatos) return <>Sin costo cargado</>
  if (r.tipoResolucion !== "REINGRESO") return null
  const partes = [
    r.repuestos > 0 ? `Repuestos ${formatPrice(r.repuestos)}` : null,
    r.manoObra > 0 ? `Mano de obra ${formatPrice(r.manoObra)}${r.manoObraEstimada ? " (estimada)" : ""}` : null,
    r.cobrado > 0 ? `Cobrado al cliente -${formatPrice(r.cobrado)}` : null,
  ].filter(Boolean)
  return <>{partes.join(" · ")}</>
}

/** Pestaña "Costos" de /garantias (446, solo ADMIN). */
export function GarantiasCostos({ sucursal }: { sucursal: string }) {
  const { formatPrice, formatDate } = useCurrency()
  const [periodo, setPeriodo] = useState<PeriodoResumen>("mes")
  const [desde, setDesde] = useState("")
  const [hasta, setHasta] = useState("")
  const [rma, setRma] = useState<{ reclamoId: string; detalle: string } | null>(null)

  const url = useMemo(() => {
    const p = new URLSearchParams({ periodo })
    if (periodo === "rango" && desde && hasta) {
      p.set("desde", desde)
      p.set("hasta", hasta)
    }
    if (sucursal) p.set("sucursal", sucursal)
    return `/api/garantias/costos?${p.toString()}`
  }, [periodo, desde, hasta, sucursal])
  const { data, error, mutate } = useSWR(url, fetcher, { revalidateOnFocus: false, keepPreviousData: true })

  const encabezado = (
    <>
      <SectionHeader
        title="Costo de las garantías"
        description={data ? `${data.periodo.etiqueta} · ${rangoTexto(data.periodo.desde, data.periodo.hasta)}` : undefined}
        actions={<SelectorPeriodo valor={periodo} onChange={setPeriodo} etiqueta="Período de los costos" />}
      />
      {periodo === "rango" ? (
        <FechasRango idBase="costos" desde={desde} hasta={hasta} onDesde={setDesde} onHasta={setHasta} />
      ) : null}
    </>
  )

  if (error) {
    return (
      <div className="space-y-4">
        {encabezado}
        <div className="rounded-lg border bg-card">
          <EmptyState
            icon={AlertTriangle}
            variant="error"
            title="No pudimos calcular los costos"
            description="Revisá tu conexión y volvé a intentar."
            action={{ label: "Reintentar", onClick: () => void mutate() }}
          />
        </div>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="space-y-4">
        {encabezado}
        <div role="status" aria-label="Cargando los costos" className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      </div>
    )
  }

  const { resumen, reclamos, pendientes } = data
  const botonProveedor = (reclamoId: string, detalle: string) => (
    <Button size="sm" variant="ghost" className="min-h-11" onClick={() => setRma({ reclamoId, detalle })}>
      Reclamo al proveedor
    </Button>
  )

  return (
    <div className="space-y-4">
      {encabezado}

      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Cifra
          titulo="Costo de los reclamos"
          valor={formatPrice(resumen.bruto)}
          ayuda={resumen.estimado > 0 ? `Incluye ${formatPrice(resumen.estimado)} estimado` : undefined}
        />
        <Cifra titulo="Recuperado de proveedores" valor={formatPrice(resumen.recuperado)} />
        <Cifra titulo="Costo neto" valor={formatPrice(resumen.neto)} />
        <Cifra
          titulo="Sobre lo facturado"
          valor={porcentajeTexto(resumen.porcentaje)}
          ayuda={resumen.facturado > 0 ? `Facturaste ${formatPrice(resumen.facturado)}` : undefined}
        />
      </div>

      {resumen.sinDatos > 0 ? (
        <StatusBanner tone="warning" icon={AlertTriangle}>
          {resumen.sinDatos === 1
            ? "Hay 1 reclamo sin costo cargado: cuenta como cero."
            : `Hay ${resumen.sinDatos} reclamos sin costo cargado: cuentan como cero.`}
        </StatusBanner>
      ) : null}

      {reclamos.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState
            icon={ShieldCheck}
            title="No aceptaste reclamos en este período"
            description="El costo de un reclamo se cuenta en la fecha en que lo aceptaste."
          />
        </div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <Desglose titulo="Por técnico de la reparación original" filas={resumen.porTecnico} />
            <Desglose titulo="Por causa" filas={resumen.porCausa} />
            <Desglose titulo="Por tipo de resolución" filas={resumen.porTipo} />
            <Card>
              <CardContent className="space-y-2 p-3 sm:p-4">
                <h3 className="text-sm font-medium">Por proveedor</h3>
                {resumen.porProveedor.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No le reclamaste nada a un proveedor por estas garantías.</p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {resumen.porProveedor.map((p) => (
                      <li key={p.clave}>
                        <div className="font-medium">
                          {p.etiqueta} <span className="text-xs font-normal text-muted-foreground">({p.cantidad})</span>
                        </div>
                        <div className="text-xs tabular-nums text-muted-foreground">
                          Reclamado {formatPrice(p.reclamado)} · Recuperado {formatPrice(p.recuperado)} · Pendiente{" "}
                          {formatPrice(p.pendiente)}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <section aria-labelledby="costos-reclamos" className="space-y-2">
            <h3 id="costos-reclamos" className="text-sm font-medium">
              Reclamos del período ({reclamos.length})
            </h3>
            <ul className="divide-y rounded-lg border bg-card">
              {reclamos.map((r) => (
                <li key={r.id} className="space-y-1 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{r.equipo ?? r.descripcion}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(r.fecha)}
                        {r.tipoResolucion ? ` · ${RESOLUCION_INFO[r.tipoResolucion].label}` : ""}
                        {esCausaReclamo(r.causa) ? ` · ${CAUSA_RECLAMO_INFO[r.causa].label}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        <DetalleCosto r={r} />
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{formatPrice(r.costo)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4">
                    <Referencia r={r} />
                    {r.reingresoId ? (
                      <Link
                        href={`/ordenes/${r.reingresoId}`}
                        className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline"
                      >
                        Re-ingreso {r.reingresoNumero ?? ""}
                      </Link>
                    ) : null}
                    {botonProveedor(r.id, r.equipo ?? r.descripcion)}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      {pendientes.length > 0 ? (
        <section aria-labelledby="costos-pendientes" className="space-y-2">
          <h3 id="costos-pendientes" className="text-sm font-medium">
            Proveedores sin responder ({pendientes.length})
          </h3>
          <p className="text-xs text-muted-foreground">De cualquier fecha, del más viejo al más nuevo.</p>
          <ul className="divide-y rounded-lg border bg-card">
            {pendientes.map((p) => (
              <li key={p.id} className="space-y-1 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">
                    {p.descripcion} · {p.proveedor}
                  </span>
                  <Badge variant={ESTADO_RMA_INFO[p.estado].badge}>{ESTADO_RMA_INFO[p.estado].label}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {p.dias === 0 ? "Desde hoy" : p.dias === 1 ? "Hace 1 día" : `Hace ${p.dias} días`}
                  {p.reclamado !== null ? ` · ${formatPrice(p.reclamado)}` : ""}
                </p>
                <div className="flex flex-wrap items-center gap-x-4">
                  <Referencia r={p} />
                  {botonProveedor(p.reclamoId, p.descripcion)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {rma ? (
        <ReclamoProveedorDialog
          reclamoId={rma.reclamoId}
          detalle={rma.detalle}
          onClose={() => setRma(null)}
          onGuardado={() => void mutate()}
        />
      ) : null}
    </div>
  )
}

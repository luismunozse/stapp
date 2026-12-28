"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
} from "lucide-react"
import { CajaSessionBanner, type SesionInfo } from "@/components/caja/caja-session-banner"
import { AperturaDialog } from "@/components/caja/apertura-dialog"
import { CierreDialog } from "@/components/caja/cierre-dialog"
import { CajaResumen } from "@/components/caja/caja-resumen"
import { MovimientoManualForm } from "@/components/caja/movimiento-manual-form"
import { MovimientosManualesList } from "@/components/caja/movimientos-manuales-list"
import { HistorialCierres } from "@/components/caja/historial-cierres"
import { ExportButton } from "@/components/caja/export-button"
import { PageShell } from "@/components/ui/page-shell"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { useCurrency } from "@/contexts/currency-context"
import { leerApi } from "@/lib/pedir-api"
import { todayInTimeZone } from "@/lib/timezone"

export default function CajaPage() {
  const router = useRouter()
  const { data: session } = useSession()
  const { timezone } = useCurrency()
  const role = session?.user?.role
  const isAdmin = role === "ADMIN"

  // Permiso opt-in por organización para que el VENDEDOR opere su turno.
  // `null` = todavía no se sabe, y NO es lo mismo que `false`.
  //
  // Para dibujar: fail-closed. Mientras no se sepa no se muestran controles
  // que el servidor va a rechazar con 403.
  //
  // Para expulsar: solo un `false` EXPLÍCITO rebota al panel. Un chequeo que
  // no se pudo completar —503, enlace caído, la columna sin migrar— no es una
  // negativa, y tratarlo como tal saca de la pantalla a alguien que sí tiene
  // el permiso. Dejarlo pasar no abre nada: las lecturas y escrituras de caja
  // son fail-closed del lado del servidor. Mismo criterio que PosAccessGate.
  const [permisoCaja, setPermisoCaja] = useState<boolean | null>(null)

  useEffect(() => {
    if (role !== "VENDEDOR") return
    let cancelado = false
    fetch("/api/org/features", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelado || !d) return
        setPermisoCaja(!!d.vendedoresManejanCaja)
      })
      .catch(() => {})
    return () => {
      cancelado = true
    }
  }, [role])

  // El middleware deja entrar al VENDEDOR a /caja a propósito: corre en el
  // Edge y ahí no se puede leer el flag. El rebote es acá.
  useEffect(() => {
    if (role === "VENDEDOR" && permisoCaja === false) {
      router.replace("/dashboard")
    }
  }, [role, permisoCaja, router])

  // Operativa del turno: abrir, cerrar con arqueo y movimientos manuales.
  // El histórico financiero —export CSV e historial de cierres— sigue detrás
  // de `isAdmin`: el vendedor opera SU turno, el dueño audita todos.
  const puedeOperarCaja = isAdmin || (role === "VENDEDOR" && permisoCaja === true)

  // Día de caja por defecto = hoy en la tz de la org (no el día UTC, que a las
  // 21:00 local en UTC-3 ya salta al día siguiente y muestra caja vacía).
  const [fecha, setFecha] = useState(() => todayInTimeZone(timezone))
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<any>(null)
  const [fallo, setFallo] = useState<unknown>(null)
  const [filtroMetodo, setFiltroMetodo] = useState("")
  const [filtroTipo, setFiltroTipo] = useState("")
  const [aperturaOpen, setAperturaOpen] = useState(false)
  const [cierreOpen, setCierreOpen] = useState(false)
  const [sesionACerrar, setSesionACerrar] = useState<string | null>(null)
  const [movRefreshKey, setMovRefreshKey] = useState(0)

  // Cada pedido lleva un número: solo la respuesta del ÚLTIMO se aplica. Sin
  // esto, al pasar rápido de día una respuesta lenta del día anterior pisaba la
  // del día elegido y la pantalla mostraba la caja de otra fecha.
  const pedidoRef = useRef(0)
  // Fecha a la que pertenecen los datos en pantalla.
  const fechaDeLosDatosRef = useRef<string | null>(null)

  const fetchData = useCallback(async () => {
    const pedido = ++pedidoRef.current
    setLoading(true)
    let cargado = false
    try {
      const params = new URLSearchParams({ fecha })
      if (filtroMetodo) params.append("metodoPago", filtroMetodo)
      if (filtroTipo) params.append("tipo", filtroTipo)
      const json = await leerApi(`/api/caja?${params.toString()}`)
      if (pedido !== pedidoRef.current) return
      fechaDeLosDatosRef.current = fecha
      setData(json)
      setFallo(null)
      cargado = true
    } catch (err) {
      console.error("Error fetching caja:", err)
      if (pedido === pedidoRef.current) setFallo(err)
    } finally {
      if (pedido === pedidoRef.current) {
        // Si falló y lo que hay en pantalla es de OTRO día, se saca: dejarlo
        // mostraba los números de ayer bajo la fecha de hoy. (Un refresco fallido
        // del mismo día conserva lo que había.)
        if (!cargado && fechaDeLosDatosRef.current !== fecha) {
          fechaDeLosDatosRef.current = null
          setData(null)
        }
        setLoading(false)
      }
    }
  }, [fecha, filtroMetodo, filtroTipo])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const cambiarDia = (delta: number) => {
    const [y, m, d] = fecha.split("-").map(Number)
    setFecha(new Date(Date.UTC(y, m - 1, d + delta)).toISOString().split("T")[0])
  }

  // "Hoy" es el día de la organización: con el día UTC, después de las 21:00 de
  // Argentina el botón "Hoy" llevaba a mañana.
  const hoy = todayInTimeZone(timezone)
  const esHoy = fecha === hoy

  const handleSessionChange = () => {
    fetchData()
    setMovRefreshKey((k) => k + 1)
  }

  // null: no se pudo leer si hay cajas abiertas, y no se dice.
  const sesionesAbiertas: SesionInfo[] | null = data?.sesionesAbiertas ?? null

  return (
    <PageShell
      title="Caja diaria"
      description="Resumen de ingresos y egresos del día"
      actions={isAdmin ? <ExportButton fecha={fecha} className="max-sm:hidden" /> : null}
    >
      {/* Mirando todas las sucursales puede haber más de una caja abierta: va una franja por caja. */}
      {puedeOperarCaja &&
        (loading || sesionesAbiertas) &&
        (loading || !sesionesAbiertas?.length ? [null] : sesionesAbiertas).map((sesion) => (
          <CajaSessionBanner
            key={sesion?.id ?? "sin-caja"}
            sesion={sesion}
            nombrarSucursal={(sesionesAbiertas?.length ?? 0) > 1}
            loading={loading}
            onAbrir={() => setAperturaOpen(true)}
            onCerrar={() => {
              setSesionACerrar(sesion?.id ?? null)
              setCierreOpen(true)
            }}
          />
        ))}

      {/* Selector de fecha */}
      <div className="flex items-center gap-2 sm:flex-wrap sm:gap-3">
        <IconButton label="Día anterior" variant="outline" onClick={() => cambiarDia(-1)}>
          <ChevronLeft className="h-4 w-4" />
        </IconButton>
        <Input
          type="date"
          aria-label="Día de la caja"
          value={fecha}
          onChange={(e) => setFecha(e.target.value)}
          className="min-w-0 flex-1 sm:w-auto sm:flex-none"
        />
        <IconButton label="Día siguiente" variant="outline" onClick={() => cambiarDia(1)} disabled={esHoy}>
          <ChevronRight className="h-4 w-4" />
        </IconButton>
        {!esHoy && (
          <Button variant="ghost" size="sm" onClick={() => setFecha(todayInTimeZone(timezone))}>
            Hoy
          </Button>
        )}
        {/* Phones: export rides in the date row (the header slot would cost a whole row) */}
        {isAdmin && <ExportButton fecha={fecha} iconOnly className="h-10 w-10 shrink-0 p-0 sm:hidden" />}
      </div>

      {!!fallo && data && <ErrorDeCarga que="la caja" error={fallo} conDatos onReintentar={fetchData} />}

      {loading && !data ? (
        <div className="space-y-4">
          {/* Skeleton: summary cards */}
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="rounded-lg border bg-card p-4 space-y-3">
                <div className="h-4 w-24 bg-muted animate-pulse rounded" />
                <div className="h-7 w-20 bg-muted animate-pulse rounded" />
                <div className="h-3 w-16 bg-muted animate-pulse rounded" />
              </div>
            ))}
          </div>
          {/* Skeleton: table rows */}
          <div className="rounded-lg border bg-card p-4 space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="flex gap-4">
                <div className="h-4 flex-1 bg-muted animate-pulse rounded" />
                <div className="h-4 flex-1 bg-muted animate-pulse rounded" />
                <div className="h-4 w-20 bg-muted animate-pulse rounded" />
              </div>
            ))}
          </div>
        </div>
      ) : data ? (
        <Tabs defaultValue="resumen">
          <div className="overflow-x-auto">
            {/* Short labels on phones so the three tabs fit without sideways scroll */}
            <TabsList className="w-auto min-w-full sm:min-w-0">
              <TabsTrigger value="resumen" className="max-sm:flex-1">Resumen</TabsTrigger>
              {puedeOperarCaja && (
                <TabsTrigger value="movimientos" className="max-sm:flex-1">
                  <span className="sm:hidden">Movimientos</span>
                  <span className="hidden sm:inline">Movimientos manuales</span>
                </TabsTrigger>
              )}
              {isAdmin && (
                <TabsTrigger value="historial" className="max-sm:flex-1">
                  <span className="sm:hidden">Cierres</span>
                  <span className="hidden sm:inline">Historial de cierres</span>
                </TabsTrigger>
              )}
            </TabsList>
          </div>

          <TabsContent value="resumen">
            <CajaResumen
              data={data}
              filtroMetodo={filtroMetodo}
              filtroTipo={filtroTipo}
              onFiltroMetodoChange={setFiltroMetodo}
              onFiltroTipoChange={setFiltroTipo}
              puedeEditar={puedeOperarCaja}
              onMovimientoActualizado={() => {
                fetchData()
                setMovRefreshKey((k) => k + 1)
              }}
            />
          </TabsContent>

          {puedeOperarCaja && (
            <TabsContent value="movimientos">
              <div className="space-y-4">
                <MovimientoManualForm
                  onCreated={() => {
                    setMovRefreshKey((k) => k + 1)
                    fetchData()
                  }}
                />
                <MovimientosManualesList fecha={fecha} refreshKey={movRefreshKey} />
              </div>
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="historial">
              <HistorialCierres />
            </TabsContent>
          )}
        </Tabs>
      ) : (
        <div className="flex flex-col items-center justify-center py-12 px-4">
          <div className="flex items-center justify-center w-16 h-16 mb-4 rounded-full bg-muted">
            <AlertCircle className="h-8 w-8 text-muted-foreground" />
          </div>
          <h3 className="text-lg font-semibold mb-2">Error al cargar datos</h3>
          <p className="text-sm text-muted-foreground text-center max-w-sm mb-4">
            No pudimos obtener la información de caja. Verificá tu conexión e intentá de nuevo.
          </p>
          <Button variant="outline" onClick={fetchData}>
            Reintentar
          </Button>
        </div>
      )}

      {/* Dialogs */}
      <AperturaDialog
        open={aperturaOpen}
        onOpenChange={setAperturaOpen}
        onSuccess={handleSessionChange}
      />

      {sesionACerrar && (
        <CierreDialog
          open={cierreOpen}
          onOpenChange={setCierreOpen}
          sesionId={sesionACerrar}
          onSuccess={handleSessionChange}
        />
      )}
    </PageShell>
  )
}

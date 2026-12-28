"use client"

import { useState, useMemo, useEffect } from "react"
import useSWR from "swr"
import { useSession } from "next-auth/react"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  CalendarDays,
  CalendarRange,
  Calendar as CalendarIcon,
  List,
  AlertCircle,
  Truck,
  CheckCircle2,
  Clock,
  Filter,
} from "lucide-react"
import {
  format,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  addDays,
  addWeeks,
  subWeeks,
  addMonths,
  subMonths,
  isToday,
  isSameMonth,
  parseISO,
} from "date-fns"
import { es } from "date-fns/locale"
import { TurnoFormDialog } from "./turno-form-dialog"
import { TurnoDetailSheet } from "./turno-detail-sheet"
import { TurnoBlock } from "./turno-block"
import { repartirEnColumnas, type Tramo } from "@/lib/turnos/columnas"
import { etiquetaTurno, rubroAgendaPorVehiculo } from "@/lib/turnos/etiqueta"
import { useCurrency } from "@/contexts/currency-context"
import { EmptyState } from "@/components/ui/empty-state"
import type { TurnoConRelaciones } from "@/types"
import { TURNO_ESTADO_STYLES } from "@/lib/turno-colors"
import { cn } from "@/lib/utils"
import { useIsMobileViewport } from "@/hooks/use-is-mobile-viewport"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"


const WEEKDAYS_SHORT = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]
const HOUR_START = 7
const HOUR_END = 21
const HOUR_HEIGHT = 56 // px por hora
const TOTAL_HEIGHT = (HOUR_END - HOUR_START) * HOUR_HEIGHT

type Vista = "dia" | "semana" | "mes" | "lista"

interface TurnosResp { turnos: TurnoConRelaciones[] }

/** El rato que ocupa el recuadro en la grilla: al menos 25 minutos, para que se pueda tocar. */
function tramoDibujado(t: TurnoConRelaciones): Tramo {
  const ini = parseISO(t.inicio)
  const finDate = t.fin ? parseISO(t.fin) : new Date(ini.getTime() + 60 * 60 * 1000)
  const inicio = ini.getHours() * 60 + ini.getMinutes()
  return { inicio, fin: Math.max(inicio + 25, finDate.getHours() * 60 + finDate.getMinutes()) }
}

/** Turnos del día con su lugar en la grilla; los que se pisan van lado a lado. */
function ubicarTurnos(turnos: TurnoConRelaciones[]) {
  const tramos = turnos.map(tramoDibujado)
  const lugares = repartirEnColumnas(tramos)
  return turnos.map((turno, i) => {
    const { inicio, fin } = tramos[i]
    const { columna, columnas } = lugares[i]
    const top = ((inicio - HOUR_START * 60) / 60) * HOUR_HEIGHT
    const height = Math.max(24, ((fin - inicio) / 60) * HOUR_HEIGHT - 2)
    const style: React.CSSProperties = { top: `${top}px`, height: `${height}px` }
    if (columnas > 1) {
      style.left = `calc(${(columna / columnas) * 100}% + 2px)`
      style.right = "auto"
      style.width = `calc(${100 / columnas}% - 4px)`
    }
    return { turno, style, compartido: columnas > 1 }
  })
}

export function AgendaView() {
  const { data: session } = useSession()
  const isAdmin = session?.user?.role === "ADMIN"

  // On phones the 7-column week grid is too narrow to read: until the user
  // picks a view, phones start on the day view, which uses the full width.
  const isMobile = useIsMobileViewport()
  const [vistaElegida, setVista] = useState<Vista | null>(null)
  const vista: Vista = vistaElegida ?? (isMobile ? "dia" : "semana")
  const [cursor, setCursor] = useState(new Date())
  const [filterTecnico, setFilterTecnico] = useState<string>("_todos_")
  const [filterEstado, setFilterEstado] = useState<string>("_todos_")
  const [filterTipo, setFilterTipo] = useState<string>("_todos_")
  // Phones fold the filter selects behind a toggle so the toolbar is one row.
  const [filtrosMovilAbiertos, setFiltrosMovilAbiertos] = useState(false)
  const filtrosActivos = filterTecnico !== "_todos_" || filterEstado !== "_todos_" || filterTipo !== "_todos_"

  const [formOpen, setFormOpen] = useState(false)
  const [editTurno, setEditTurno] = useState<TurnoConRelaciones | null>(null)
  const [detailTurno, setDetailTurno] = useState<TurnoConRelaciones | null>(null)
  const [defaultInicio, setDefaultInicio] = useState<Date | null>(null)

  // Rango según vista
  const { rangeStart, rangeEnd, days } = useMemo(() => {
    if (vista === "dia") {
      return { rangeStart: cursor, rangeEnd: cursor, days: [cursor] }
    }
    if (vista === "mes") {
      const mStart = startOfMonth(cursor)
      const mEnd = endOfMonth(cursor)
      const gridStart = startOfWeek(mStart, { weekStartsOn: 1 })
      const gridEnd = endOfWeek(mEnd, { weekStartsOn: 1 })
      const arr: Date[] = []
      let d = gridStart
      while (d <= gridEnd) {
        arr.push(d)
        d = addDays(d, 1)
      }
      return { rangeStart: gridStart, rangeEnd: gridEnd, days: arr }
    }
    const start = startOfWeek(cursor, { weekStartsOn: 1 })
    const end = endOfWeek(cursor, { weekStartsOn: 1 })
    return {
      rangeStart: start,
      rangeEnd: end,
      days: Array.from({ length: 7 }, (_, i) => addDays(start, i)),
    }
  }, [vista, cursor])

  const desde = format(rangeStart, "yyyy-MM-dd")
  const hasta = format(rangeEnd, "yyyy-MM-dd")

  const queryParts = [`desde=${desde}`, `hasta=${hasta}`]
  if (filterTecnico !== "_todos_") queryParts.push(`tecnicoId=${filterTecnico}`)
  if (filterEstado !== "_todos_") queryParts.push(`estado=${filterEstado}`)

  const { data, error, isLoading, mutate } = useSWR<TurnosResp>(
    `/api/turnos?${queryParts.join("&")}`,
    leerApi,
    { revalidateOnFocus: true, refreshInterval: 60000 },
  )

  // Stats globales (semana actual visible)
  const { data: statsData } = useSWR<TurnosResp>(
    `/api/turnos?desde=${format(startOfWeek(new Date(), { weekStartsOn: 1 }), "yyyy-MM-dd")}&hasta=${format(endOfWeek(new Date(), { weekStartsOn: 1 }), "yyyy-MM-dd")}`,
    leerApi,
    { refreshInterval: 120000 },
  )

  const { data: tecnicosData } = useSWR<any>(
    isAdmin ? "/api/tecnicos" : null,
    leerApi,
  )
  const tecnicos: { id: string; nombre: string }[] = useMemo(() => {
    return Array.isArray(tecnicosData) ? tecnicosData : (tecnicosData?.tecnicos || [])
  }, [tecnicosData])

  const turnosFiltrados = useMemo(() => {
    const all = data?.turnos || []
    if (filterTipo === "_todos_") return all
    return all.filter(t => t.tipo === filterTipo)
  }, [data, filterTipo])

  const turnosPorDia = useMemo(() => {
    const map = new Map<string, TurnoConRelaciones[]>()
    for (const t of turnosFiltrados) {
      const key = format(parseISO(t.inicio), "yyyy-MM-dd")
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(t)
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.inicio.localeCompare(b.inicio))
    }
    return map
  }, [turnosFiltrados])

  const stats = useMemo(() => {
    const all = statsData?.turnos || []
    const hoyKey = format(new Date(), "yyyy-MM-dd")
    const hoy = all.filter(t => format(parseISO(t.inicio), "yyyy-MM-dd") === hoyKey && t.estado !== "cancelado")
    const enCamino = all.filter(t => t.estado === "en_camino")
    const realizados = all.filter(t => t.estado === "realizado" || t.estado === "orden_generada")
    const sinAsignar = all.filter(t => !t.tecnicoId && t.estado !== "cancelado" && t.estado !== "no_show")
    return {
      hoy: hoy.length,
      enCamino: enCamino.length,
      realizados: realizados.length,
      sinAsignar: sinAsignar.length,
    }
  }, [statsData])

  // Navegación
  const onPrev = () => setCursor(
    vista === "dia" ? addDays(cursor, -1)
    : vista === "mes" ? subMonths(cursor, 1)
    : subWeeks(cursor, 1),
  )
  const onNext = () => setCursor(
    vista === "dia" ? addDays(cursor, 1)
    : vista === "mes" ? addMonths(cursor, 1)
    : addWeeks(cursor, 1),
  )
  const onHoy = () => setCursor(new Date())

  const handleNuevoSlot = (day: Date, hour?: number) => {
    setEditTurno(null)
    const d = new Date(day)
    if (hour !== undefined) {
      d.setHours(hour, 0, 0, 0)
    } else {
      d.setHours(9, 0, 0, 0)
    }
    setDefaultInicio(d)
    setFormOpen(true)
  }

  const handleEditFromDetail = (t: TurnoConRelaciones) => {
    setDetailTurno(null)
    setEditTurno(t)
    setDefaultInicio(null)
    setFormOpen(true)
  }

  const horas = useMemo(() => {
    const arr: number[] = []
    for (let h = HOUR_START; h < HOUR_END; h++) arr.push(h)
    return arr
  }, [])

  const labelRango = useMemo(() => {
    if (vista === "dia") {
      return format(cursor, "EEEE d 'de' MMMM yyyy", { locale: es })
    }
    if (vista === "mes") {
      return format(cursor, "MMMM yyyy", { locale: es })
    }
    const start = startOfWeek(cursor, { weekStartsOn: 1 })
    const end = endOfWeek(cursor, { weekStartsOn: 1 })
    const sameMonth = start.getMonth() === end.getMonth()
    if (sameMonth) {
      return `${format(start, "d")} – ${format(end, "d 'de' MMMM yyyy", { locale: es })}`
    }
    return `${format(start, "d 'de' MMM", { locale: es })} – ${format(end, "d 'de' MMM yyyy", { locale: es })}`
  }, [cursor, vista])

  // Phones: a short range label so it fits next to the arrows ("sáb 21 de nov")
  const labelCorto = useMemo(() => {
    if (vista === "dia") return format(cursor, "EEE d 'de' MMM", { locale: es })
    if (vista === "mes") return format(cursor, "MMMM yyyy", { locale: es })
    const start = startOfWeek(cursor, { weekStartsOn: 1 })
    const end = endOfWeek(cursor, { weekStartsOn: 1 })
    return `${format(start, "d MMM", { locale: es })} – ${format(end, "d MMM", { locale: es })}`
  }, [cursor, vista])

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Stats chips: one row of four compact tiles on phones */}
      <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
        <StatCard icon={<CalendarDays className="h-4 w-4" />} label="Hoy" value={stats.hoy} tone="blue" />
        <StatCard icon={<Truck className="h-4 w-4" />} label="En camino" value={stats.enCamino} tone="amber" />
        <StatCard icon={<CheckCircle2 className="h-4 w-4" />} label="Realizados" value={stats.realizados} tone="emerald" sub="semana" />
        <StatCard icon={<AlertCircle className="h-4 w-4" />} label="Sin técnico" value={stats.sinAsignar} tone="red" sub="semana" />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-2 sm:gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-1">
          <Button variant="outline" size="icon" onClick={onPrev} aria-label="Anterior" className="h-9 w-9">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="sm" onClick={onHoy} className="h-9">Hoy</Button>
          <Button variant="outline" size="icon" onClick={onNext} aria-label="Siguiente" className="h-9 w-9">
            <ChevronRight className="h-4 w-4" />
          </Button>
          {/* first-letter: "capitalize" also turned "de" into "De" */}
          <span className="min-w-0 truncate text-sm font-medium first-letter:uppercase ml-2 sm:hidden">{labelCorto}</span>
          <span className="hidden min-w-0 truncate text-sm font-medium first-letter:uppercase sm:ml-3 sm:inline">{labelRango}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border bg-card p-0.5">
            <VistaBtn active={vista === "dia"} onClick={() => setVista("dia")} icon={<Clock className="h-3.5 w-3.5" />} label="Día" />
            <VistaBtn active={vista === "semana"} onClick={() => setVista("semana")} icon={<CalendarRange className="h-3.5 w-3.5" />} label="Semana" />
            <VistaBtn active={vista === "mes"} onClick={() => setVista("mes")} icon={<CalendarIcon className="h-3.5 w-3.5" />} label="Mes" />
            <VistaBtn active={vista === "lista"} onClick={() => setVista("lista")} icon={<List className="h-3.5 w-3.5" />} label="Lista" />
          </div>

          <Button
            type="button"
            variant={filtrosMovilAbiertos ? "secondary" : "outline"}
            size="icon"
            className="relative h-9 w-9 sm:hidden"
            onClick={() => setFiltrosMovilAbiertos((v) => !v)}
            aria-label="Filtros"
            aria-expanded={filtrosMovilAbiertos}
          >
            <Filter className="h-4 w-4" />
            {filtrosActivos && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />}
          </Button>

          {/* Filters: inline on sm+ (display: contents keeps the old wrap), a 2-column panel on phones */}
          <div
            className={cn(
              "contents max-sm:order-last max-sm:w-full max-sm:grid-cols-2 max-sm:gap-2",
              filtrosMovilAbiertos ? "max-sm:grid" : "max-sm:hidden",
            )}
          >
          {isAdmin && (
            <Select value={filterTecnico} onValueChange={setFilterTecnico}>
              <SelectTrigger aria-label="Filtrar por técnico" className="w-[160px] h-9 max-sm:col-span-2 max-sm:w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_todos_">Todos los técnicos</SelectItem>
                {tecnicos.map((t) => (
                  <SelectItem key={t.id} value={t.id}>{t.nombre}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Select value={filterTipo} onValueChange={setFilterTipo}>
            <SelectTrigger aria-label="Filtrar por tipo de turno" className="w-[140px] h-9 max-sm:w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="_todos_">Todos los tipos</SelectItem>
              <SelectItem value="visita_diagnostico">Diagnóstico</SelectItem>
              <SelectItem value="reparacion_onsite">Reparación on-site</SelectItem>
              <SelectItem value="retiro">Retiro</SelectItem>
              <SelectItem value="entrega">Entrega</SelectItem>
              <SelectItem value="mantenimiento">Mantenimiento</SelectItem>
            </SelectContent>
          </Select>

          <Select value={filterEstado} onValueChange={setFilterEstado}>
            <SelectTrigger aria-label="Filtrar por estado" className="w-[140px] h-9 max-sm:w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="_todos_">Todos los estados</SelectItem>
              <SelectItem value="agendado">Agendado</SelectItem>
              <SelectItem value="confirmado">Confirmado</SelectItem>
              <SelectItem value="en_camino">En camino</SelectItem>
              <SelectItem value="realizado">Realizado</SelectItem>
              <SelectItem value="orden_generada">Con orden</SelectItem>
              <SelectItem value="cancelado">Cancelado</SelectItem>
              <SelectItem value="no_show">No se presentó</SelectItem>
            </SelectContent>
          </Select>
          </div>

          {/* Phones: icon-only, so the view switcher can show words instead of icons */}
          <Button onClick={() => handleNuevoSlot(new Date())} className="max-sm:ml-auto max-sm:h-9 max-sm:w-9 max-sm:px-0">
            <Plus className="h-4 w-4 sm:mr-2" />
            <span className="max-sm:sr-only">Nuevo turno</span>
          </Button>
        </div>
      </div>

      {/* Vista */}
      {error && !isLoading && (
        <ErrorDeCarga que="los turnos" error={error} conDatos={!!data} onReintentar={() => mutate()} />
      )}
      {/* Sin datos no se dibuja: la grilla vacía parece una agenda libre. */}
      {error && !data && !isLoading ? null : vista === "lista" ? (
        <ListaView
          days={days}
          turnosPorDia={turnosPorDia}
          isLoading={isLoading}
          onClick={(t) => setDetailTurno(t)}
          onNuevo={(d) => handleNuevoSlot(d)}
        />
      ) : vista === "mes" ? (
        <MesView
          cursor={cursor}
          days={days}
          turnosPorDia={turnosPorDia}
          isLoading={isLoading}
          onTurnoClick={(t) => setDetailTurno(t)}
          onDayClick={(d) => { setCursor(d); setVista("dia") }}
          onNuevoEnDia={(d) => handleNuevoSlot(d)}
        />
      ) : (
        <TimelineView
          vista={vista}
          days={days}
          horas={horas}
          turnosPorDia={turnosPorDia}
          isLoading={isLoading}
          onTurnoClick={(t) => setDetailTurno(t)}
          onSlotClick={handleNuevoSlot}
        />
      )}

      <TurnoFormDialog
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditTurno(null) }}
        onSaved={() => mutate()}
        turno={editTurno}
        defaultInicio={defaultInicio}
      />

      <TurnoDetailSheet
        open={!!detailTurno}
        onClose={() => setDetailTurno(null)}
        turno={detailTurno}
        onChanged={() => { mutate(); setDetailTurno(null) }}
        onEdit={handleEditFromDetail}
        soloEstado={session?.user?.role === "TECNICO"}
      />
    </div>
  )
}

// ============================================
// Subcomponentes
// ============================================

function VistaBtn({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`
        inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium transition-colors sm:px-3
        ${active ? "bg-primary text-primary-foreground" : "hover:bg-accent"}
      `}
    >
      {/* Phones: words — four look-alike calendar icons were guesswork */}
      <span className="hidden sm:inline-flex">{icon}</span>
      <span>{label}</span>
    </button>
  )
}

function StatCard({
  icon, label, value, tone, sub,
}: {
  icon: React.ReactNode
  label: string
  value: number
  tone: "blue" | "amber" | "emerald" | "red"
  sub?: string
}) {
  const tones = {
    blue: "bg-info-50 text-info-700 border-info-200/50 dark:bg-info/15 dark:text-info-300 dark:border-info/30",
    amber: "bg-warning-50 text-warning-700 border-warning-200/50 dark:bg-warning/15 dark:text-warning-300 dark:border-warning/30",
    emerald: "bg-success-50 text-success-700 border-success-200/50 dark:bg-success/15 dark:text-success-300 dark:border-success/30",
    red: "bg-destructive/10 text-destructive-text border-destructive/25",
  }
  return (
    <div className={`min-w-0 rounded-lg border p-2 sm:p-3 ${tones[tone]}`}>
      <div className="flex items-center gap-1.5 text-xs font-medium opacity-80">
        <span className="shrink-0 max-sm:hidden">{icon}</span>
        <span className="truncate">{label}</span>
        {sub && <span className="text-xs opacity-70 ml-auto max-sm:hidden">{sub}</span>}
      </div>
      <div className="text-lg leading-tight sm:text-2xl sm:leading-normal font-bold mt-0.5 sm:mt-1">{value}</div>
    </div>
  )
}

function TimelineView({
  vista, days, horas, turnosPorDia, isLoading, onTurnoClick, onSlotClick,
}: {
  vista: Vista
  days: Date[]
  horas: number[]
  turnosPorDia: Map<string, TurnoConRelaciones[]>
  isLoading: boolean
  onTurnoClick: (t: TurnoConRelaciones) => void
  onSlotClick: (day: Date, hour: number) => void
}) {
  // Marcador "ahora"
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(t)
  }, [])

  const nowOffsetPx = useMemo(() => {
    const h = now.getHours()
    const m = now.getMinutes()
    if (h < HOUR_START || h >= HOUR_END) return null
    const min = h * 60 + m
    return ((min - HOUR_START * 60) / 60) * HOUR_HEIGHT
  }, [now])

  return (
    <div className="border rounded-lg bg-card overflow-hidden">
      {/* Header con días */}
      <div className="grid border-b bg-muted/30" style={{ gridTemplateColumns: `48px repeat(${days.length}, 1fr)` }}>
        <div />
        {days.map((day) => {
          const today = isToday(day)
          return (
            <div key={day.toISOString()} className="px-2 py-2 text-center border-l">
              <div className="text-xs text-muted-foreground uppercase tracking-wide">
                {WEEKDAYS_SHORT[(day.getDay() + 6) % 7]}
              </div>
              <div className={`text-base font-semibold ${today ? "text-primary" : ""}`}>
                {format(day, "d")}
              </div>
            </div>
          )
        })}
      </div>

      {/* Grid horario */}
      <div className="relative overflow-auto" style={{ maxHeight: "min(70vh, 700px)" }}>
        {isLoading && (
          <div className="absolute inset-0 z-10 bg-background/60 backdrop-blur-sm flex items-center justify-center text-sm text-muted-foreground">
            Cargando…
          </div>
        )}
        <div
          className="grid relative"
          style={{
            gridTemplateColumns: `48px repeat(${days.length}, 1fr)`,
            height: `${TOTAL_HEIGHT}px`,
          }}
        >
          {/* Columna de horas */}
          <div className="relative">
            {horas.map((h) => (
              <div
                key={h}
                className="absolute left-0 right-0 text-xs text-muted-foreground pr-1 text-right"
                style={{ top: `${(h - HOUR_START) * HOUR_HEIGHT - 5}px` }}
              >
                {h.toString().padStart(2, "0")}:00
              </div>
            ))}
          </div>

          {/* Columnas día */}
          {days.map((day) => {
            const key = format(day, "yyyy-MM-dd")
            const turnos = turnosPorDia.get(key) || []
            const today = isToday(day)
            return (
              <div key={key} className="relative border-l">
                {/* Grid lines */}
                {horas.map((h) => (
                  // Atajo del mouse: con el teclado se agenda desde "Nuevo turno".
                  // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                  <div
                    key={h}
                    className="absolute left-0 right-0 border-t border-border/50 hover:bg-accent/30 cursor-pointer"
                    style={{ top: `${(h - HOUR_START) * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }}
                    onClick={() => onSlotClick(day, h)}
                    title={`Crear turno a las ${h}:00`}
                  />
                ))}
                {/* Línea "ahora" */}
                {today && nowOffsetPx != null && (
                  <div
                    className="absolute left-0 right-0 z-10 pointer-events-none"
                    style={{ top: `${nowOffsetPx}px` }}
                  >
                    <div className="h-px bg-destructive" />
                    <div className="absolute -left-1 -top-1 w-2 h-2 rounded-full bg-destructive" />
                  </div>
                )}
                {/* Turnos */}
                {ubicarTurnos(turnos).map(({ turno: t, style, compartido }) => (
                  <TurnoBlock
                    key={t.id}
                    turno={t}
                    onClick={() => onTurnoClick(t)}
                    style={style}
                    variant="calendar"
                    compact={vista === "semana"}
                    angosto={compartido}
                  />
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function MesView({
  cursor, days, turnosPorDia, isLoading, onTurnoClick, onDayClick, onNuevoEnDia,
}: {
  cursor: Date
  days: Date[]
  turnosPorDia: Map<string, TurnoConRelaciones[]>
  isLoading: boolean
  onTurnoClick: (t: TurnoConRelaciones) => void
  onDayClick: (day: Date) => void
  onNuevoEnDia: (day: Date) => void
}) {
  const { rubro } = useCurrency()
  const porVehiculo = rubroAgendaPorVehiculo(rubro)
  const weeks: Date[][] = useMemo(() => {
    const out: Date[][] = []
    for (let i = 0; i < days.length; i += 7) {
      out.push(days.slice(i, i + 7))
    }
    return out
  }, [days])

  return (
    <div className="border rounded-lg bg-card overflow-hidden relative">
      {isLoading && (
        <div className="absolute inset-0 z-10 bg-background/60 backdrop-blur-sm flex items-center justify-center text-sm text-muted-foreground">
          Cargando…
        </div>
      )}
      {/* Header días */}
      <div className="grid grid-cols-7 border-b bg-muted/30">
        {WEEKDAYS_SHORT.map((d) => (
          <div key={d} className="px-2 py-2 text-center text-xs text-muted-foreground uppercase tracking-wide border-l first:border-l-0">
            {d}
          </div>
        ))}
      </div>

      {/* Grid semanas */}
      <div className="grid grid-cols-7 auto-rows-fr">
        {weeks.flat().map((day) => {
          const key = format(day, "yyyy-MM-dd")
          const turnos = turnosPorDia.get(key) || []
          const isCurMonth = isSameMonth(day, cursor)
          const today = isToday(day)
          const maxVisible = 3
          const visibles = turnos.slice(0, maxVisible)
          const extra = turnos.length - maxVisible

          return (
            <div
              key={key}
              className={`
                border-l border-t first:border-l-0 min-h-[56px] sm:min-h-[110px] flex flex-col
                ${isCurMonth ? "bg-card" : "bg-muted/20"}
                ${today ? "ring-2 ring-inset ring-primary/40" : ""}
              `}
            >
              <button
                type="button"
                onClick={() => onDayClick(day)}
                className="flex items-center justify-between px-1.5 py-1 hover:bg-accent/40 transition-colors"
              >
                <span className={`
                  text-xs font-semibold
                  ${!isCurMonth ? "text-muted-foreground/50" : ""}
                  ${today ? "text-primary" : ""}
                `}>
                  {format(day, "d")}
                </span>
                {turnos.length > 0 && (
                  <span className="text-xs text-muted-foreground">{turnos.length}</span>
                )}
              </button>

              {/* Phones: cells are too narrow for times and names, show one dot per turno (tap the day to open it) */}
              {turnos.length > 0 && (
                <div className="flex flex-wrap gap-0.5 px-1.5 pb-1 sm:hidden" aria-hidden>
                  {visibles.map((t) => (
                    <span key={t.id} className={`w-1.5 h-1.5 rounded-full ${TURNO_ESTADO_STYLES[t.estado].dot}`} />
                  ))}
                </div>
              )}
              <div className="flex-1 px-1 pb-1 space-y-0.5 overflow-hidden max-sm:hidden">
                {visibles.map((t) => {
                  const { titulo } = etiquetaTurno(t, porVehiculo)
                  return (
                    <button
                      key={t.id}
                      onClick={() => onTurnoClick(t)}
                      className={`
                        w-full flex items-center gap-1 px-1 py-0.5 rounded text-xs
                        hover:bg-accent transition-colors text-left
                      `}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${TURNO_ESTADO_STYLES[t.estado].dot}`} />
                      <span className="font-medium shrink-0">{format(parseISO(t.inicio), "HH:mm")}</span>
                      <span className="truncate opacity-80">{titulo}</span>
                    </button>
                  )
                })}
                {extra > 0 && (
                  <button
                    onClick={() => onDayClick(day)}
                    className="w-full text-left px-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    +{extra} más
                  </button>
                )}
                {turnos.length === 0 && isCurMonth && (
                  <button
                    onClick={() => onNuevoEnDia(day)}
                    className="w-full opacity-0 hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity text-xs text-muted-foreground hover:text-primary text-left px-1"
                  >
                    + agregar
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ListaView({
  days, turnosPorDia, isLoading, onClick, onNuevo,
}: {
  days: Date[]
  turnosPorDia: Map<string, TurnoConRelaciones[]>
  isLoading: boolean
  onClick: (t: TurnoConRelaciones) => void
  onNuevo: (day: Date) => void
}) {
  const diasConData = days.filter(d => (turnosPorDia.get(format(d, "yyyy-MM-dd")) || []).length > 0)

  if (isLoading) {
    return <div className="text-center py-12 text-sm text-muted-foreground">Cargando…</div>
  }
  if (diasConData.length === 0) {
    return (
      <div className="border rounded-lg bg-card">
        <EmptyState
          icon={CalendarDays}
          title="Sin turnos en este rango"
          description="No hay citas programadas para este período."
          action={{ label: "Crear turno", onClick: () => onNuevo(new Date()) }}
        />
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {diasConData.map((day) => {
        const key = format(day, "yyyy-MM-dd")
        const turnos = turnosPorDia.get(key) || []
        return (
          <div key={key} className="border rounded-lg bg-card overflow-hidden">
            <div className="px-3 sm:px-4 py-2 bg-muted/40 border-b flex items-center justify-between">
              <h3 className="text-sm font-semibold first-letter:uppercase">
                {format(day, "EEEE d 'de' MMMM", { locale: es })}
              </h3>
              <span className="text-xs text-muted-foreground">{turnos.length} turno{turnos.length !== 1 ? "s" : ""}</span>
            </div>
            {turnos.map((t) => (
              <TurnoBlock key={t.id} turno={t} onClick={() => onClick(t)} variant="list" />
            ))}
          </div>
        )
      })}
    </div>
  )
}

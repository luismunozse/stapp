"use client"

import { useState, useEffect, useCallback } from "react"
import { useRouter } from "next/navigation"
import {
  Search,
  Filter,
  Eye,
  Mail,
  Phone,
  Building2,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  Users,
  UserCheck,
  Flame,
  TrendingUp,
  Sparkles,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageShell } from "@/components/ui/page-shell"
import { DataTablePagination } from "@/components/ui/data-table"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useSuperadminFetch } from "@/hooks/use-superadmin-fetch"
import { cn } from "@/lib/utils"
import { DEFAULT_TIMEZONE } from "@/lib/timezone"
import { AroCarga } from "@/components/ui/spinner"

interface Lead {
  id: string
  nombre: string | null
  email: string | null
  telefono: string | null
  empresa: string | null
  estado: string
  origen: string
  interes: string | null
  plan_interes: string | null
  notas: string | null
  created_at: string
  ultima_interaccion: string | null
  score: number
  urgencia: "alta" | "media" | "baja" | null
  ciudad: string | null
  sistema_actual: string | null
  cantidad_tecnicos: number | null
  resumen_conversacion: string | null
  chatbot_conversaciones?: { id: string }[]
}

const urgenciaColors: Record<string, string> = {
  alta: "bg-red-500/10 text-destructive-text border-red-200",
  media: "bg-amber-500/10 text-warning-text border-amber-200",
  baja: "bg-muted text-muted-foreground border-border",
}

function scoreBadgeClass(score: number): string {
  if (score >= 80) return "bg-red-500/10 text-destructive-text border-red-200"
  if (score >= 60) return "bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-200"
  if (score >= 40) return "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400 border-yellow-200"
  return "bg-muted text-muted-foreground border-border"
}

const PAGE_SIZE = 50

interface LeadsResponse {
  leads: Lead[]
  total: number
  stats: { calientes: number; calificados: number; convertidos: number }
}

const estadoColors: Record<string, string> = {
  NUEVO: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  CONTACTADO: "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400",
  CALIFICADO: "bg-purple-500/10 text-purple-700 dark:text-purple-400",
  CONVERTIDO: "bg-green-500/10 text-success-text",
  DESCARTADO: "bg-muted text-muted-foreground",
}

export function LeadsContent() {
  const router = useRouter()
  const { data, error, loading, fetchData } = useSuperadminFetch<LeadsResponse>({ showErrorToast: true })
  const [search, setSearch] = useState("")
  const [estado, setEstado] = useState("TODOS")
  const [origen, setOrigen] = useState("TODOS")
  const [urgencia, setUrgencia] = useState("TODOS")
  const [minScore, setMinScore] = useState("0")
  const [sort, setSort] = useState("score_desc")
  const [page, setPage] = useState(1)

  // Otro filtro es otra lista: se empieza por la primera página.
  const filtrar = (cambiar: (valor: string) => void) => (valor: string) => {
    cambiar(valor)
    setPage(1)
  }

  const loadLeads = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) })
    if (search) params.set("search", search)
    if (estado !== "TODOS") params.set("estado", estado)
    if (origen !== "TODOS") params.set("origen", origen)
    if (urgencia !== "TODOS") params.set("urgencia", urgencia)
    if (minScore !== "0") params.set("minScore", minScore)
    if (sort) params.set("sort", sort)
    await fetchData(`/api/superadmin/leads?${params.toString()}`)
  }, [fetchData, search, estado, origen, urgencia, minScore, sort, page])

  useEffect(() => {
    loadLeads()
  }, [loadLeads])

  const leads = data?.leads || []
  const total = data?.total || 0

  const stats = { total, ...(data?.stats ?? { calientes: 0, calificados: 0, convertidos: 0 }) }

  return (
    <PageShell
      title="Leads"
      carga={{ que: "los leads", error, conDatos: !!data, onReintentar: loadLeads }}
      description="Potenciales clientes capturados desde el chatbot y formularios"
      actions={
        <Button variant="outline" size="sm" onClick={loadLeads} disabled={loading}>
          <RefreshCw className={cn("w-4 h-4 mr-2", loading && "animate-spin")} />
          Actualizar
        </Button>
      }
    >

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-4 pb-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-500/10">
                <Users className="w-4 h-4 text-blue-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.total}</p>
                <p className="text-xs text-muted-foreground">Total</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4 pb-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-red-500/10">
                <Flame className="w-4 h-4 text-destructive-text" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.calientes}</p>
                <p className="text-xs text-muted-foreground">Calientes (≥80)</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4 pb-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-purple-500/10">
                <TrendingUp className="w-4 h-4 text-purple-500" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.calificados}</p>
                <p className="text-xs text-muted-foreground">Calificados (≥70)</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4 pb-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-green-500/10">
                <UserCheck className="w-4 h-4 text-success-text" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.convertidos}</p>
                <p className="text-xs text-muted-foreground">Convertidos</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="pt-4 pb-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                aria-label="Buscar por nombre, email, teléfono"
                placeholder="Buscar por nombre, email, teléfono..."
                value={search}
                onChange={(e) => filtrar(setSearch)(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && loadLeads()}
                className="pl-9"
              />
            </div>
            <Select value={estado} onValueChange={filtrar(setEstado)}>
              <SelectTrigger aria-label="Estado" className="w-full sm:w-[160px]">
                <Filter className="w-4 h-4 mr-2" />
                <SelectValue placeholder="Estado" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODOS">Todos</SelectItem>
                <SelectItem value="NUEVO">Nuevo</SelectItem>
                <SelectItem value="CONTACTADO">Contactado</SelectItem>
                <SelectItem value="CALIFICADO">Calificado</SelectItem>
                <SelectItem value="CONVERTIDO">Convertido</SelectItem>
                <SelectItem value="DESCARTADO">Descartado</SelectItem>
              </SelectContent>
            </Select>
            <Select value={origen} onValueChange={filtrar(setOrigen)}>
              <SelectTrigger aria-label="Origen" className="w-full sm:w-[140px]">
                <SelectValue placeholder="Origen" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODOS">Todos los orígenes</SelectItem>
                <SelectItem value="CHATBOT">Chatbot</SelectItem>
                <SelectItem value="FORMULARIO">Formulario</SelectItem>
                <SelectItem value="OTRO">Otro</SelectItem>
              </SelectContent>
            </Select>
            <Select value={urgencia} onValueChange={filtrar(setUrgencia)}>
              <SelectTrigger aria-label="Urgencia" className="w-full sm:w-[140px]">
                <Flame className="w-4 h-4 mr-2" />
                <SelectValue placeholder="Urgencia" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODOS">Toda urgencia</SelectItem>
                <SelectItem value="alta">Alta</SelectItem>
                <SelectItem value="media">Media</SelectItem>
                <SelectItem value="baja">Baja</SelectItem>
              </SelectContent>
            </Select>
            <Select value={minScore} onValueChange={filtrar(setMinScore)}>
              <SelectTrigger aria-label="Puntaje mínimo" className="w-full sm:w-[140px]">
                <Sparkles className="w-4 h-4 mr-2" />
                <SelectValue placeholder="Score mín." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Score: cualquiera</SelectItem>
                <SelectItem value="40">Score ≥ 40</SelectItem>
                <SelectItem value="60">Score ≥ 60</SelectItem>
                <SelectItem value="70">Score ≥ 70</SelectItem>
                <SelectItem value="80">Score ≥ 80</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={filtrar(setSort)}>
              <SelectTrigger aria-label="Ordenar por" className="w-full sm:w-[160px]">
                <TrendingUp className="w-4 h-4 mr-2" />
                <SelectValue placeholder="Ordenar" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="score_desc">Score (mayor primero)</SelectItem>
                <SelectItem value="score_asc">Score (menor primero)</SelectItem>
                <SelectItem value="created_desc">Más recientes</SelectItem>
                <SelectItem value="created_asc">Más antiguos</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Leads list */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {total} lead{total !== 1 ? "s" : ""} encontrado{total !== 1 ? "s" : ""}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading && !data ? (
            <div className="flex items-center justify-center py-12">
              <AroCarga className="w-6 h-6 text-muted-foreground" />
            </div>
          ) : leads.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <Users className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <p>No se encontraron leads</p>
            </div>
          ) : (
            <div className="space-y-2">
              {leads.map((lead) => (
                <div
                  key={lead.id}
                  className="flex items-center gap-4 p-3 rounded-lg border hover:bg-muted/50 cursor-pointer transition-colors"
                  onClick={() => router.push(`/superadmin/leads/${lead.id}`)}
                >
                  {/* Avatar */}
                  <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-semibold text-sm flex-shrink-0">
                    {lead.nombre?.[0]?.toUpperCase() || lead.email?.[0]?.toUpperCase() || "?"}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {lead.nombre ? (
                        <span className="font-medium truncate">{lead.nombre}</span>
                      ) : lead.email ? (
                        <span className="font-medium truncate">{lead.email.split("@")[0]}</span>
                      ) : (
                        <span className="font-medium italic text-muted-foreground">Sin nombre</span>
                      )}
                      <Badge variant="outline" className={cn("text-xs px-1.5 py-0 font-semibold", scoreBadgeClass(lead.score))}>
                        <Sparkles className="w-2.5 h-2.5 mr-0.5" />
                        {lead.score}
                      </Badge>
                      {lead.urgencia && (
                        <Badge variant="outline" className={cn("text-xs px-1.5 py-0", urgenciaColors[lead.urgencia])}>
                          <Flame className="w-2.5 h-2.5 mr-0.5" />
                          {lead.urgencia}
                        </Badge>
                      )}
                      <Badge variant="secondary" className={cn("text-xs px-1.5 py-0", estadoColors[lead.estado])}>
                        {lead.estado}
                      </Badge>
                      <Badge variant="outline" className="text-xs px-1.5 py-0">
                        {lead.origen}
                      </Badge>
                      {lead.plan_interes && (
                        <Badge variant="outline" className="text-xs px-1.5 py-0">
                          Interés: {lead.plan_interes}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground flex-wrap">
                      {lead.email && (
                        <span className="flex items-center gap-1 truncate">
                          <Mail className="w-3 h-3" />
                          {lead.email}
                        </span>
                      )}
                      {lead.telefono && (
                        <span className="flex items-center gap-1">
                          <Phone className="w-3 h-3" />
                          {lead.telefono}
                        </span>
                      )}
                      {lead.empresa && (
                        <span className="flex items-center gap-1 truncate">
                          <Building2 className="w-3 h-3" />
                          {lead.empresa}
                        </span>
                      )}
                      {lead.ciudad && (
                        <span className="flex items-center gap-1 truncate">📍 {lead.ciudad}</span>
                      )}
                      {lead.cantidad_tecnicos !== null && (
                        <span className="flex items-center gap-1">👥 {lead.cantidad_tecnicos} tec.</span>
                      )}
                    </div>
                    {lead.resumen_conversacion ? (
                      <p className="text-xs text-foreground/80 mt-1 line-clamp-2" title={lead.resumen_conversacion}>
                        {lead.resumen_conversacion}
                      </p>
                    ) : lead.interes ? (
                      <p className="text-xs text-muted-foreground/80 mt-0.5 truncate italic" title={lead.interes}>
                        “{lead.interes}”
                      </p>
                    ) : null}
                  </div>

                  {/* Date + action */}
                  <div className="flex items-center gap-3 flex-shrink-0">
                    <span className="text-xs text-muted-foreground hidden sm:block">
                      {new Date(lead.created_at).toLocaleDateString("es-AR", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: DEFAULT_TIMEZONE,
                      })}
                    </span>
                    {lead.chatbot_conversaciones && lead.chatbot_conversaciones.length > 0 && (
                      <Badge variant="outline" className="text-xs gap-1 border-violet-300 text-violet-700 dark:text-violet-400">
                        <MessageSquare className="w-3 h-3" />
                        Chat
                      </Badge>
                    )}
                    <Eye className="w-4 h-4 text-muted-foreground" aria-label="Ver detalle" />
                  </div>
                </div>
              ))}
              <DataTablePagination page={page} pageSize={PAGE_SIZE} total={total} dataLength={leads.length} onPageChange={setPage} />
            </div>
          )}
        </CardContent>
      </Card>
    </PageShell>
  )
}

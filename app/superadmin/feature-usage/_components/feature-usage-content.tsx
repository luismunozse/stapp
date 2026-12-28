"use client"

import { useState, useEffect, useCallback } from "react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { PageShell } from "@/components/ui/page-shell"
import { Input } from "@/components/ui/input"
import {
  Puzzle,
  RefreshCw,
  Search,
  ArrowUpDown,
  CheckCircle2,
  XCircle,
  TrendingUp,
  AlertTriangle,
  Zap,
  BarChart3,
  Clock,
} from "lucide-react"
import { useSuperadminFetch } from "@/hooks/use-superadmin-fetch"
import { cn } from "@/lib/utils"
import { DEFAULT_TIMEZONE } from "@/lib/timezone"
import { AroCarga } from "@/components/ui/spinner"

interface FeatureAdoption {
  feature: string
  label: string
  usingCount: number
  totalOrgs: number
  percentage: number
}

interface OrgUsage {
  id: string
  nombre: string
  slug: string
  adoptionScore: number
  featuresActivas: number
  totalFeatures: number
  ordenes: number
  ventas: number
  clientes: number
  tecnicos: number
  vendedores: number
  fecha: string
  features: Record<string, boolean>
  featureCounts: Record<string, number>
}

interface FeatureUsageData {
  summary: {
    totalOrgs: number
    avgAdoption: number
    lowAdoption: number
    midAdoption: number
    highAdoption: number
    zeroAdoption: number
    lastUpdate: string | null
  }
  featureAdoption: FeatureAdoption[]
  organizations: OrgUsage[]
  featureLabels: Record<string, string>
}

const adoptionColor = (score: number) => {
  if (score >= 70) return "text-success-text"
  if (score >= 30) return "text-warning-text"
  return "text-destructive-text"
}

const adoptionBg = (score: number) => {
  if (score >= 70) return "bg-green-500"
  if (score >= 30) return "bg-amber-500"
  return "bg-red-500"
}

export function FeatureUsageContent() {
  const { data, error, loading, fetchData } = useSuperadminFetch<FeatureUsageData>({ showErrorToast: true })
  const [search, setSearch] = useState("")
  const [sortBy, setSortBy] = useState<"adoption" | "ordenes" | "nombre">("adoption")
  const [expandedOrg, setExpandedOrg] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    await fetchData("/api/superadmin/stats/feature-usage")
  }, [fetchData])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Los datos los calcula el cron diario: sin ninguna corrida no hay lastUpdate.
  const sinDatosMsg = data && !data.summary.lastUpdate
    ? "Todavía no hay datos: el cron diario de uso de funciones no corrió."
    : "Sin organizaciones activas para analizar."

  const filteredOrgs = (data?.organizations || [])
    .filter(o => !search || o.nombre.toLowerCase().includes(search.toLowerCase()) || o.slug.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      if (sortBy === "adoption") return a.adoptionScore - b.adoptionScore
      if (sortBy === "ordenes") return b.ordenes - a.ordenes
      return a.nombre.localeCompare(b.nombre)
    })

  return (
    <PageShell
      title="Uso de funciones"
      carga={{ que: "el uso de funciones", error, conDatos: !!data, onReintentar: loadData }}
      description="Adopción de funcionalidades por organización"
      actions={
        <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
          {loading ? <AroCarga className="h-4 w-4 mr-2" /> : <RefreshCw className="h-4 w-4 mr-2" />}
          Actualizar
        </Button>
      }
      meta={
        data?.summary.lastUpdate && (
            <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
              <Clock className="h-3 w-3" />
              Tracking actualizado: {new Date(data.summary.lastUpdate).toLocaleDateString("es-AR", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                timeZone: DEFAULT_TIMEZONE,
              })}
              <span className="text-muted-foreground">· cron diario 3 AM</span>
            </p>
        )
      }
    >

      {/* Summary Cards */}
      {loading && !data ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Card key={i} className="animate-pulse">
              <CardHeader className="pb-2"><div className="h-4 w-20 bg-muted rounded" /></CardHeader>
              <CardContent><div className="h-7 w-12 bg-muted rounded" /></CardContent>
            </Card>
          ))}
        </div>
      ) : data ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Orgs analizadas</CardTitle>
              <div className="p-2 rounded-lg bg-blue-100 dark:bg-blue-950"><Puzzle className="h-4 w-4 text-blue-600" /></div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{data.summary.totalOrgs}</div>
              <p className="text-xs text-muted-foreground">Activas con tracking</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Adopción promedio</CardTitle>
              <div className="p-2 rounded-lg bg-green-100 dark:bg-green-950"><TrendingUp className="h-4 w-4 text-success-text" /></div>
            </CardHeader>
            <CardContent>
              <div className={`text-2xl font-bold ${adoptionColor(data.summary.avgAdoption)}`}>
                {data.summary.avgAdoption}%
              </div>
              <p className="text-xs text-muted-foreground">{Object.keys(data.featureLabels).length} features evaluadas</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Alta adopción</CardTitle>
              <div className="p-2 rounded-lg bg-emerald-100 dark:bg-emerald-950"><Zap className="h-4 w-4 text-success-text" /></div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-success-text">{data.summary.highAdoption}</div>
              <p className="text-xs text-muted-foreground">≥ 70% features</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Adopción media</CardTitle>
              <div className="p-2 rounded-lg bg-amber-100 dark:bg-amber-950"><BarChart3 className="h-4 w-4 text-warning-text" /></div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-warning-text">{data.summary.midAdoption}</div>
              <p className="text-xs text-muted-foreground">30 – 69% features</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Baja adopción</CardTitle>
              <div className="p-2 rounded-lg bg-red-100 dark:bg-red-950"><AlertTriangle className="h-4 w-4 text-destructive-text" /></div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-destructive-text">{data.summary.lowAdoption}</div>
              <p className="text-xs text-muted-foreground">
                &lt; 30% features
                {data.summary.zeroAdoption > 0 && (
                  <span className="block text-xs text-red-500/80">
                    {data.summary.zeroAdoption} sin uso (0%)
                  </span>
                )}
              </p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Feature Adoption Chart */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Puzzle className="h-5 w-5" />
              Adopción por función
            </CardTitle>
            <CardDescription>% de orgs que usan cada funcionalidad</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {(data?.featureAdoption || []).map(f => (
                <div key={f.feature}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm">{f.label}</span>
                    <span className={cn("text-sm font-medium", adoptionColor(f.percentage))}>
                      {f.percentage}%
                    </span>
                  </div>
                  <div className="w-full h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      className={cn("h-full rounded-full transition-all", adoptionBg(f.percentage))}
                      style={{ width: `${f.percentage}%` }}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {f.usingCount} de {f.totalOrgs} orgs
                  </p>
                </div>
              ))}
              {(!data || data.featureAdoption.length === 0) && !loading && (
                <p className="text-sm text-muted-foreground text-center py-8">
                  {sinDatosMsg}
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Organizations Table */}
        <div className="lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Puzzle className="h-5 w-5" />
                Adopción por organización
              </CardTitle>
              <div className="flex gap-2 mt-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input aria-label="Buscar organización" placeholder="Buscar organización..." value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
                </div>
                <Button variant="outline" size="sm" onClick={() => setSortBy(s => s === "adoption" ? "ordenes" : s === "ordenes" ? "nombre" : "adoption")}>
                  <ArrowUpDown className="h-4 w-4 mr-1" />
                  {sortBy === "adoption" ? "Adopción" : sortBy === "ordenes" ? "Órdenes" : "Nombre"}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-2 max-h-[600px] overflow-y-auto">
                {filteredOrgs.map(org => (
                  <div key={org.id}>
                    <button
                      type="button"
                      aria-expanded={expandedOrg === org.id}
                      className="flex w-full items-center justify-between py-3 px-3 text-left border rounded-lg hover:bg-muted/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      onClick={() => setExpandedOrg(expandedOrg === org.id ? null : org.id)}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="font-medium truncate">{org.nombre}</p>
                          <Badge variant="outline" className="text-xs shrink-0">
                            {org.featuresActivas}/{org.totalFeatures}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">{org.slug}.stapp.com.ar</p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right hidden sm:block">
                          <p className="text-sm">{org.ordenes} ord</p>
                          <p className="text-xs text-muted-foreground">{org.clientes} clientes</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-20 h-2 bg-muted rounded-full overflow-hidden">
                            <div className={cn("h-full rounded-full", adoptionBg(org.adoptionScore))} style={{ width: `${org.adoptionScore}%` }} />
                          </div>
                          <span className={cn("text-sm font-bold w-10 text-right", adoptionColor(org.adoptionScore))}>
                            {org.adoptionScore}%
                          </span>
                        </div>
                      </div>
                    </button>

                    {/* Expanded: feature detail */}
                    {expandedOrg === org.id && (
                      <div className="ml-3 mr-3 mb-2 p-3 bg-muted/30 rounded-b-lg border border-t-0">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {Object.entries(data?.featureLabels || {}).map(([key, label]) => {
                            const active = org.features[key]
                            const count = org.featureCounts?.[key] ?? 0
                            return (
                              <div key={key} className="flex items-center gap-1.5 text-sm">
                                {active ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 text-success-text shrink-0" />
                                ) : (
                                  <XCircle className="h-3.5 w-3.5 text-muted-foreground/40 shrink-0" />
                                )}
                                <span className={active ? "text-foreground" : "text-muted-foreground"}>
                                  {label}
                                </span>
                                {active && count > 0 && (
                                  <Badge variant="outline" className="text-xs leading-none px-1 py-0 h-4 ml-auto">
                                    {count.toLocaleString("es-AR")}
                                  </Badge>
                                )}
                              </div>
                            )
                          })}
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 pt-3 border-t text-xs text-muted-foreground">
                          <span>{org.tecnicos} técnico{org.tecnicos !== 1 ? "s" : ""}</span>
                          <span>{org.vendedores} vendedor{org.vendedores !== 1 ? "es" : ""}</span>
                          <span>{org.clientes.toLocaleString("es-AR")} clientes</span>
                          <span>{org.ordenes.toLocaleString("es-AR")} órdenes</span>
                          <span>{org.ventas.toLocaleString("es-AR")} ventas</span>
                          <span className="ml-auto">
                            Tracking: {org.fecha
                              ? new Date(org.fecha).toLocaleDateString("es-AR", {
                                  day: "2-digit",
                                  month: "short",
                                  year: "numeric",
                                  timeZone: DEFAULT_TIMEZONE,
                                })
                              : "—"}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                {filteredOrgs.length === 0 && !loading && (
                  <p className="text-center text-muted-foreground py-8">
                    {data?.organizations.length === 0
                      ? sinDatosMsg
                      : "No hay organizaciones que coincidan con la búsqueda."}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  )
}

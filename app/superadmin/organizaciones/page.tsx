"use client"

import { useState, useEffect, useCallback, useRef, useMemo } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { PageShell } from "@/components/ui/page-shell"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { EnlaceFila } from "@/components/ui/enlace-fila"
import { DataTable, Column } from "@/components/ui/data-table"
import { Search, Eye, Power, PowerOff, Building2, Download, CheckCircle, XCircle, X, Phone, AlertTriangle, Users, CreditCard, CalendarPlus, TrendingUp, ExternalLink, Trash2, Copy, MoreHorizontal } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { formatDate } from "@/lib/utils"
import type { CSVColumn } from "@/lib/csv-export"
import { exportarLista } from "@/lib/superadmin/exportar-lista"
import { useSuperadminFetch, useSuperadminMutation } from "@/hooks/use-superadmin-fetch"
import { useLastUpdated } from "@/hooks/use-last-updated"
import { LastUpdated } from "@/components/superadmin/last-updated"
import type { OrganizationListItem, OrganizationsKpis } from "@/types/superadmin"
import { getEffectivePlanLabel, isEffectivelyPremium, isTrialExpired, isActiveExpired } from "@/lib/subscription-status"
import { AroCarga } from "@/components/ui/spinner"
import { toast } from "sonner"

const PAGE_SIZE = 20

const COLUMNAS_CSV: CSVColumn<OrganizationListItem>[] = [
  { key: "nombre", header: "nombre" },
  { key: "slug", header: "slug" },
  { key: "email", header: "email" },
  { key: "telefono", header: "telefono" },
  { key: "subscription", header: "plan", transform: (sub) => getEffectivePlanLabel(sub) },
  { key: "activo", header: "estado", transform: (activo) => (activo ? "Activa" : "Inactiva") },
  { key: "created_at", header: "creada" },
]

interface OrgsResponse {
  organizations: OrganizationListItem[]
  total: number
  kpis?: OrganizationsKpis
}

/** Los talleres de una acción en lote, por nombre: una cantidad sola no deja ver un error. */
function TalleresElegidos({ orgs }: { orgs: { id: string; nombre: string }[] }) {
  return (
    <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-sm">
      {orgs.map((org) => (
        <li key={org.id}>{org.nombre}</li>
      ))}
    </ul>
  )
}

export default function OrganizacionesPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [organizations, setOrganizations] = useState<OrganizationListItem[]>([])
  const [kpis, setKpis] = useState<OrganizationsKpis | null>(null)
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [adminEmail, setAdminEmail] = useState("")
  const [debouncedAdminEmail, setDebouncedAdminEmail] = useState("")
  const [statusFilter, setStatusFilter] = useState("")
  const [planFilter, setPlanFilter] = useState("")
  const [page, setPage] = useState(1)
  const [exportando, setExportando] = useState(false)
  const [total, setTotal] = useState(0)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [selectedKeys, setSelectedIds] = useState<string[]>([])
  const [confirmDeactivateOpen, setConfirmDeactivateOpen] = useState(false)
  const [confirmToggleOrg, setConfirmToggleOrg] = useState<{ id: string; nombre: string; activo: boolean } | null>(null)
  // La API exige un motivo para suspender (queda en suspension_reason y en el audit log).
  const [suspendReason, setSuspendReason] = useState("")
  const [confirmDeleteOrg, setConfirmDeleteOrg] = useState<{ id: string; nombre: string } | null>(null)
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const debounceAdminEmailRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Sorting — persistido en URL query params
  const [sortKey, setSortKey] = useState(searchParams.get("sort") || "")
  const [sortDir, setSortDir] = useState<"asc" | "desc">(
    (searchParams.get("dir") as "asc" | "desc") || "desc"
  )

  const { data: leido, error, loading, fetchData } = useSuperadminFetch<OrgsResponse>()
  const { mutate } = useSuperadminMutation()
  const { mutate: bulkMutate, loading: cambiandoEstado } = useSuperadminMutation()
  const { mutate: archivarLote, loading: archivandoLote } = useSuperadminMutation<{
    message: string
    fallidas: { id: string; nombre: string; motivo: string }[]
  }>()
  const bulkLoading = cambiandoEstado || archivandoLote
  const { formattedLastUpdated, markUpdated } = useLastUpdated()

  // Solo cuentan los elegidos que se ven: los de otra página u otro filtro no entran
  // en una acción que no los muestra.
  const elegidos = organizations.filter((org) => selectedKeys.includes(org.id))
  const selectedIds = elegidos.map((org) => org.id)
  const viendoArchivadas = statusFilter === "archived"

  const handleSort = (key: string) => {
    let newDir: "asc" | "desc" = "asc"
    if (sortKey === key) {
      newDir = sortDir === "asc" ? "desc" : "asc"
    }
    setSortKey(key)
    setSortDir(newDir)
    setPage(1)
    // Persistir en URL
    const params = new URLSearchParams(window.location.search)
    params.set("sort", key)
    params.set("dir", newDir)
    router.replace(`?${params.toString()}`, { scroll: false })
  }

  // Debounce search input — 400ms sin botón
  const handleSearchChange = (value: string) => {
    setSearch(value)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      setDebouncedSearch(value)
      setPage(1)
    }, 400)
  }

  const handleAdminEmailChange = (value: string) => {
    setAdminEmail(value)
    if (debounceAdminEmailRef.current) clearTimeout(debounceAdminEmailRef.current)
    debounceAdminEmailRef.current = setTimeout(() => {
      setDebouncedAdminEmail(value)
      setPage(1)
    }, 400)
  }

  const filtros = useMemo<Record<string, string>>(
    () => ({
      ...(debouncedSearch && { search: debouncedSearch }),
      ...(debouncedAdminEmail && { admin_email: debouncedAdminEmail }),
      ...(statusFilter && { status: statusFilter }),
      ...(planFilter && { plan: planFilter }),
      ...(sortKey && { sort: sortKey, dir: sortDir }),
    }),
    [debouncedSearch, debouncedAdminEmail, statusFilter, planFilter, sortKey, sortDir]
  )

  const fetchOrganizations = useCallback(async () => {
    const params = new URLSearchParams({ ...filtros, page: page.toString(), limit: PAGE_SIZE.toString() })

    const result = await fetchData(`/api/superadmin/organizations?${params}`)
    if (result) {
      setOrganizations(result.organizations || [])
      setTotal(result.total || 0)
      if (result.kpis) setKpis(result.kpis)
      markUpdated()
    }
  }, [page, filtros, fetchData])

  useEffect(() => {
    fetchOrganizations()
  }, [fetchOrganizations])

  const handleExportCSV = async () => {
    setExportando(true)
    await exportarLista<OrganizationListItem>({
      url: "/api/superadmin/organizations",
      filtros,
      campo: "organizations",
      columnas: COLUMNAS_CSV,
      archivo: "organizaciones",
    })
    setExportando(false)
  }

  const performToggle = async (
    org: { id: string; nombre: string; activo: boolean },
    reason?: string
  ) => {
    setTogglingId(org.id)
    await mutate(
      `/api/superadmin/organizations/${org.id}/toggle-status`,
      {
        method: "POST",
        body: org.activo ? { activo: false, reason } : { activo: true },
        successMessage: org.activo
          ? `${org.nombre} desactivada`
          : `${org.nombre} activada`,
        errorMessage: "Error al cambiar el estado",
        onSuccess: fetchOrganizations,
      }
    )
    setTogglingId(null)
  }

  const handleToggleStatus = async (
    e: React.MouseEvent,
    org: OrganizationListItem
  ) => {
    e.stopPropagation()
    if (org.activo) {
      // Desactivar: pedir confirmación antes (acción visible, reversible pero impacta usuarios)
      setSuspendReason("")
      setConfirmToggleOrg({ id: org.id, nombre: org.nombre, activo: org.activo })
      return
    }
    await performToggle({ id: org.id, nombre: org.nombre, activo: org.activo })
  }

  const handleExportSelectedCSV = () => {
    if (elegidos.length === 0) return
    const csv = [
      "nombre,slug,email,telefono,plan,estado,creada",
      ...elegidos.map((org) =>
        [
          `"${org.nombre}"`,
          org.slug,
          org.email || "-",
          org.telefono || "-",
          getEffectivePlanLabel(org.subscription),
          org.activo ? "Activa" : "Inactiva",
          org.created_at,
        ].join(",")
      ),
    ].join("\n")
    const blob = new Blob([csv], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `organizaciones-seleccionadas-${new Date().toISOString().split("T")[0]}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleBulkToggle = async (activo: boolean, motivo?: string) => {
    await bulkMutate("/api/superadmin/organizations/bulk-toggle", {
      method: "POST",
      body: activo ? { ids: selectedIds, activo } : { ids: selectedIds, activo, motivo },
      successMessage: activo
        ? `${selectedIds.length} organizaciones activadas`
        : `${selectedIds.length} organizaciones desactivadas`,
      errorMessage: "Error al cambiar estado en lote",
      onSuccess: () => {
        setSelectedIds([])
        fetchOrganizations()
      },
    })
  }

  const handleDeleteOrg = async () => {
    if (!confirmDeleteOrg) return
    setDeletingId(confirmDeleteOrg.id)
    await bulkMutate(`/api/superadmin/organizations/${confirmDeleteOrg.id}`, {
      method: "DELETE",
      successMessage: `"${confirmDeleteOrg.nombre}" archivada`,
      errorMessage: "Error al archivar la organización",
      onSuccess: () => {
        setConfirmDeleteOrg(null)
        setDeletingId(null)
        fetchOrganizations()
      },
    })
    setDeletingId(null)
  }

  const handleBulkDelete = async () => {
    await archivarLote("/api/superadmin/organizations/bulk-delete", {
      method: "POST",
      body: { ids: selectedIds },
      errorMessage: "Error al archivar organizaciones",
      onSuccess: ({ message, fallidas }) => {
        if (fallidas.length > 0) toast.warning(message, { duration: 15000 })
        else toast.success(message)
        setSelectedIds(fallidas.map((f) => f.id))
        setConfirmBulkDelete(false)
        fetchOrganizations()
      },
    })
  }

  const columns: Column<OrganizationListItem>[] = [
    {
      key: "nombre",
      header: "Organización",
      sortable: true,
      render: (org) => {
        // Health indicator basado en última actividad
        let healthColor = "bg-red-500" // sin actividad o > 30 días
        let healthTitle = "Sin actividad reciente (>30 días)"
        if (org.last_activity_at) {
          const daysSince = Math.floor(
            (Date.now() - new Date(org.last_activity_at).getTime()) / (1000 * 60 * 60 * 24)
          )
          if (daysSince <= 7) {
            healthColor = "bg-green-500"
            healthTitle = `Activa (hace ${daysSince}d)`
          } else if (daysSince <= 30) {
            healthColor = "bg-amber-500"
            healthTitle = `Actividad moderada (hace ${daysSince}d)`
          }
        }
        const dupTitle = org.possibleDuplicates && org.possibleDuplicates.length > 0
          ? `Posible duplicado de: ${org.possibleDuplicates.map((d) => `${d.nombre} (${d.slug})`).join(", ")}`
          : ""
        return (
          <div className="flex items-start gap-2">
            <span
              className={`mt-1.5 h-2.5 w-2.5 rounded-full shrink-0 ${healthColor}`}
              title={healthTitle}
            />
            <div>
              <div className="font-medium flex items-center gap-1.5">
                <EnlaceFila href={`/superadmin/organizaciones/${org.id}`} className="hover:underline">{org.nombre}</EnlaceFila>
                {org.possibleDuplicates && org.possibleDuplicates.length > 0 && (
                  <span
                    title={dupTitle}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold text-amber-700 bg-amber-100 dark:text-amber-300 dark:bg-amber-950 border border-amber-300 dark:border-amber-800"
                  >
                    <Copy className="h-3 w-3" />
                    Posible duplicado
                  </span>
                )}
              </div>
              <a
                href={`https://${org.slug}.stapp.com.ar`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="text-sm text-muted-foreground hover:text-primary hover:underline inline-flex items-center gap-1"
              >
                {org.slug}.stapp.com.ar
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )
      },
    },
    {
      key: "email",
      header: "Email",
      hideOnMobile: true,
      render: (org) =>
        org.email ? (
          <span className="truncate max-w-[200px] block" title={org.email}>
            {org.email}
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">Sin datos</span>
        ),
    },
    {
      key: "telefono",
      header: "Teléfono",
      hideOnMobile: true,
      render: (org) => org.telefono ? (
        <span className="flex items-center gap-1">
          <Phone className="h-3 w-3 text-muted-foreground" />
          {org.telefono}
        </span>
      ) : (
        <span className="text-muted-foreground text-xs">Sin datos</span>
      ),
    },
    {
      key: "usersCount",
      header: "Usuarios",
      sortable: true,
      className: "text-center",
      render: (org) => org.usersCount,
    },
    {
      key: "subscription",
      header: "Plan",
      sortable: true,
      render: (org) => {
        const label = getEffectivePlanLabel(org.subscription)
        const isPremium = isEffectivelyPremium(org.subscription)
        const isExpired = isTrialExpired(org.subscription) || isActiveExpired(org.subscription)

        return (
          <Badge variant={isPremium ? "default" : isExpired ? "destructive" : "secondary"}>
            {label}
          </Badge>
        )
      },
    },
    {
      key: "trial_days",
      header: "Trial",
      hideOnMobile: true,
      render: (org) => {
        if (isEffectivelyPremium(org.subscription)) {
          return <Badge variant="default">Pago</Badge>
        }

        // Usar trial_end real de la suscripción
        const trialEnd = org.subscription?.trial_end
          ? new Date(org.subscription.trial_end)
          : null

        if (!trialEnd) {
          return <span className="text-muted-foreground text-xs">-</span>
        }

        const now = new Date()
        const daysLeft = Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))

        if (daysLeft <= 0) {
          return (
            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium text-destructive-text bg-red-100 dark:bg-red-950">
              Expirado
            </span>
          )
        }

        const color =
          daysLeft > 14
            ? "text-success-text bg-green-100 dark:bg-green-950"
            : daysLeft > 5
              ? "text-warning-text bg-amber-100 dark:bg-amber-950"
              : "text-destructive-text bg-red-100 dark:bg-red-950"
        return (
          <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${color}`}>
            {daysLeft}d
          </span>
        )
      },
    },
    {
      key: "activo",
      header: "Estado",
      sortable: true,
      render: (org) => (
        <Badge variant={org.deleted_at ? "secondary" : org.activo ? "default" : "destructive"}>
          {org.deleted_at ? "Archivada" : org.activo ? "Activa" : "Inactiva"}
        </Badge>
      ),
    },
    {
      key: "created_at",
      header: "Creada",
      sortable: true,
      hideOnMobile: true,
      render: (org) => formatDate(org.created_at),
    },
    {
      key: "actions",
      header: "Acciones",
      render: (org) => (
        <div role="presentation" className="flex gap-1" onClick={(e) => e.stopPropagation()}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => router.push(`/superadmin/organizaciones/${org.id}`)}
            title="Ver detalle"
          >
            <Eye className="h-4 w-4" />
          </Button>
          {/* Una archivada se restaura o se borra desde su detalle. */}
          {!org.deleted_at && (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={(e) => handleToggleStatus(e, org)}
                title={org.activo ? "Desactivar" : "Activar"}
                disabled={togglingId === org.id}
              >
                {togglingId === org.id ? (
                  <AroCarga className="h-4 w-4" />
                ) : org.activo ? (
                  <PowerOff className="h-4 w-4 text-destructive-text" />
                ) : (
                  <Power className="h-4 w-4 text-success-text" />
                )}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    title="Más acciones"
                    disabled={deletingId === org.id}
                  >
                    {deletingId === org.id ? (
                      <AroCarga className="h-4 w-4" />
                    ) : (
                      <MoreHorizontal className="h-4 w-4" />
                    )}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem
                    onClick={() => setConfirmDeleteOrg({ id: org.id, nombre: org.nombre })}
                    className="text-destructive-text hover:bg-red-50 dark:hover:bg-red-950 focus:bg-red-50 dark:focus:bg-red-950"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Archivar
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      ),
    },
  ]

  return (
    <PageShell
      title="Organizaciones"
      carga={{ que: "las organizaciones", error, conDatos: !!leido, onReintentar: fetchOrganizations }}
      description="Gestioná todas las organizaciones del sistema"
      icon={Building2}
      meta={
        <LastUpdated
          formattedLastUpdated={formattedLastUpdated}
          onRefresh={fetchOrganizations}
          loading={loading}
        />
      }
      actions={
        <Button
          variant="outline"
          onClick={handleExportCSV}
          disabled={organizations.length === 0 || exportando}
        >
          {exportando ? <AroCarga className="h-4 w-4 mr-2" /> : <Download className="h-4 w-4 mr-2" />}
          Exportar CSV
        </Button>
      }
    >

      {/* KPIs */}
      {kpis ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
          {[
            {
              title: "Total organizaciones",
              value: kpis.totalOrgs,
              icon: Building2,
              description: "Registradas en el sistema",
              color: "text-blue-600",
              bgColor: "bg-blue-100 dark:bg-blue-950",
              filter: () => {
                setStatusFilter("")
                setPlanFilter("")
                setPage(1)
              },
            },
            {
              title: "En prueba",
              value: kpis.activeTrial,
              icon: Users,
              description: "Con la prueba vigente",
              color: "text-warning-text",
              bgColor: "bg-amber-100 dark:bg-amber-950",
              filter: () => {
                setStatusFilter("active")
                setPlanFilter("trial")
                setPage(1)
              },
            },
            {
              title: "Profesional",
              value: kpis.premium,
              icon: CreditCard,
              description: "Con plan de pago activo",
              color: "text-success-text",
              bgColor: "bg-green-100 dark:bg-green-950",
              filter: () => {
                setStatusFilter("")
                setPlanFilter("premium")
                setPage(1)
              },
            },
            {
              title: "Nuevas este mes",
              value: kpis.newThisMonth,
              icon: CalendarPlus,
              description: "Creadas en el mes actual",
              color: "text-purple-600",
              bgColor: "bg-purple-100 dark:bg-purple-950",
              filter: undefined as (() => void) | undefined,
            },
            {
              title: "Tasa de conversión",
              value: `${kpis.conversionRate}%`,
              icon: TrendingUp,
              description: "Free → Profesional",
              color: "text-cyan-600",
              bgColor: "bg-cyan-100 dark:bg-cyan-950",
              filter: undefined as (() => void) | undefined,
            },
          ].map((stat) => {
            const Icon = stat.icon
            const clickable = !!stat.filter
            return (
              <Card
                key={stat.title}
                onClick={stat.filter}
                role={clickable ? "button" : undefined}
                tabIndex={clickable ? 0 : undefined}
                onKeyDown={clickable ? (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    stat.filter?.()
                  }
                } : undefined}
                className={`transition-all ${clickable ? "cursor-pointer hover:shadow-md hover:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary" : ""}`}
              >
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">
                    {stat.title}
                  </CardTitle>
                  <div className={`p-2 rounded-lg ${stat.bgColor}`}>
                    <Icon className={`h-4 w-4 ${stat.color}`} />
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{stat.value}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {stat.description}
                  </p>
                </CardContent>
              </Card>
            )
          })}
        </div>
      ) : loading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Card key={i} className="animate-pulse">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <div className="h-4 w-24 bg-muted rounded" />
                <div className="h-8 w-8 bg-muted rounded-lg" />
              </CardHeader>
              <CardContent>
                <div className="h-7 w-16 bg-muted rounded mb-1" />
                <div className="h-3 w-20 bg-muted rounded" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex flex-col lg:flex-row gap-4">
            <div className="flex-1 relative max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Buscar por nombre, slug o email"
                placeholder="Buscar por nombre, slug o email..."
                value={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                className="pl-9"
              />
            </div>
            <div className="flex-1 relative max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Email del admin (registro)"
                placeholder="Email del admin (registro)..."
                value={adminEmail}
                onChange={(e) => handleAdminEmailChange(e.target.value)}
                className="pl-9"
              />
            </div>
            <div className="flex gap-2">
              <Select
                value={statusFilter || "all"}
                onValueChange={(value) => {
                  setStatusFilter(value === "all" ? "" : value)
                  setPage(1)
                }}
              >
                <SelectTrigger aria-label="Estado" className="w-[150px]">
                  <SelectValue placeholder="Todos los estados" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los estados</SelectItem>
                  <SelectItem value="active">Activas</SelectItem>
                  <SelectItem value="inactive">Inactivas</SelectItem>
                  <SelectItem value="no_activity">Sin actividad (30d)</SelectItem>
                  <SelectItem value="archived">Archivadas</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={planFilter || "all"}
                onValueChange={(value) => {
                  setPlanFilter(value === "all" ? "" : value)
                  setPage(1)
                }}
              >
                <SelectTrigger aria-label="Plan" className="w-[150px]">
                  <SelectValue placeholder="Todos los planes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los planes</SelectItem>
                  <SelectItem value="free">Free / Trial</SelectItem>
                  <SelectItem value="trial">Trial vigente</SelectItem>
                  <SelectItem value="premium">Profesional (pago)</SelectItem>
                  <SelectItem value="trial_expired">Trial expirado</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mb-4 p-3 rounded-lg bg-muted/50 border">
              <span className="text-sm font-medium">
                {selectedIds.length} seleccionados
              </span>
              <div className="flex flex-wrap gap-2 ml-auto">
                <Button
                  size="sm"
                  variant="outline"
                  className="text-success-text border-green-600 hover:bg-green-50"
                  onClick={() => handleBulkToggle(true)}
                  disabled={bulkLoading}
                >
                  {bulkLoading ? (
                    <AroCarga className="h-4 w-4 mr-1.5" />
                  ) : (
                    <CheckCircle className="h-4 w-4 mr-1.5" />
                  )}
                  Activar seleccionados
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive-text border-red-600 hover:bg-red-50"
                  onClick={() => {
                    setSuspendReason("")
                    setConfirmDeactivateOpen(true)
                  }}
                  disabled={bulkLoading}
                >
                  <XCircle className="h-4 w-4 mr-1.5" />
                  Desactivar seleccionados
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleExportSelectedCSV}
                >
                  <Download className="h-4 w-4 mr-1.5" />
                  Exportar seleccionadas
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => setConfirmBulkDelete(true)}
                  disabled={bulkLoading}
                >
                  <Trash2 className="h-4 w-4 mr-1.5" />
                  Archivar seleccionados
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedIds([])}
                  disabled={bulkLoading}
                >
                  <X className="h-4 w-4 mr-1.5" />
                  Deseleccionar
                </Button>
              </div>
            </div>
          )}
          <DataTable
            data={organizations}
            columns={columns}
            keyExtractor={(org) => org.id}
            rowLabel={(org) => org.nombre}
            loading={loading}
            emptyMessage={viendoArchivadas ? "No hay organizaciones archivadas" : "No se encontraron organizaciones"}
            onRowClick={(org) => router.push(`/superadmin/organizaciones/${org.id}`)}
            sortKey={sortKey}
            sortDirection={sortDir}
            onSort={handleSort}
            selectable={!viendoArchivadas}
            selectedKeys={selectedIds}
            onSelectionChange={setSelectedIds}
            pagination={{
              page,
              pageSize: PAGE_SIZE,
              total,
              onPageChange: setPage,
            }}
          />
        </CardContent>
      </Card>

      {/* Modal de confirmación para desactivar una sola organización */}
      <Dialog open={!!confirmToggleOrg} onOpenChange={(open) => !open && setConfirmToggleOrg(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive-text" />
              Desactivar organización
            </DialogTitle>
            <DialogDescription>
              Estás por desactivar <strong>&quot;{confirmToggleOrg?.nombre}&quot;</strong>.
              Sus usuarios perderán acceso al sistema. Esta acción se puede revertir.
              El motivo queda registrado en el audit log.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label htmlFor="list-suspend-reason">Motivo de la suspensión</Label>
            <Textarea
              id="list-suspend-reason"
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Ej: falta de pago, uso indebido, solicitud del cliente…"
              rows={3}
              maxLength={500}
            />
          </div>
          <div className="flex gap-3 justify-end pt-2">
            <Button
              variant="outline"
              onClick={() => setConfirmToggleOrg(null)}
              disabled={togglingId === confirmToggleOrg?.id}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                if (!confirmToggleOrg) return
                const target = confirmToggleOrg
                const reason = suspendReason.trim()
                setConfirmToggleOrg(null)
                setSuspendReason("")
                await performToggle(target, reason)
              }}
              disabled={togglingId === confirmToggleOrg?.id || !suspendReason.trim()}
            >
              {togglingId === confirmToggleOrg?.id ? (
                <>
                  <AroCarga className="h-4 w-4 mr-2" />
                  Desactivando...
                </>
              ) : (
                <>
                  <PowerOff className="h-4 w-4 mr-2" />
                  Desactivar
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal de confirmación para desactivar en lote */}
      <Dialog open={confirmDeactivateOpen} onOpenChange={setConfirmDeactivateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive-text" />
              Confirmar desactivación
            </DialogTitle>
            <DialogDescription>
              Estás por desactivar {selectedIds.length} organización{selectedIds.length > 1 ? "es" : ""}.
              Los usuarios de estas organizaciones perderán acceso al sistema.
              Esta acción se puede revertir. El motivo queda registrado en el audit log.
            </DialogDescription>
          </DialogHeader>
          <TalleresElegidos orgs={elegidos} />
          <div className="space-y-1.5 py-2">
            <Label htmlFor="bulk-suspend-reason">Motivo de la suspensión</Label>
            <Textarea
              id="bulk-suspend-reason"
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Ej: falta de pago, uso indebido, solicitud del cliente…"
              rows={3}
              maxLength={500}
            />
          </div>
          <div className="flex gap-3 justify-end pt-2">
            <Button
              variant="outline"
              onClick={() => setConfirmDeactivateOpen(false)}
              disabled={bulkLoading}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                await handleBulkToggle(false, suspendReason.trim())
                setConfirmDeactivateOpen(false)
              }}
              disabled={bulkLoading || !suspendReason.trim()}
            >
              {bulkLoading ? (
                <>
                  <AroCarga className="h-4 w-4 mr-2" />
                  Desactivando...
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4 mr-2" />
                  Desactivar {selectedIds.length}
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog: Confirmar archivado individual (soft delete; el borrado definitivo es desde el detalle) */}
      <Dialog open={!!confirmDeleteOrg} onOpenChange={(open) => !open && setConfirmDeleteOrg(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive-text" />
              Archivar organización
            </DialogTitle>
            <DialogDescription>
              Estás por archivar <strong>&quot;{confirmDeleteOrg?.nombre}&quot;</strong>: sus usuarios pierden
              el acceso y se cancela su débito automático. Los datos se conservan: la encontrás con el filtro
              &quot;Archivadas&quot; y desde su detalle la podés restaurar o borrar definitivamente.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="outline" onClick={() => setConfirmDeleteOrg(null)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleDeleteOrg} disabled={!!deletingId}>
              {deletingId ? (
                <>
                  <AroCarga className="h-4 w-4 mr-2" />
                  Archivando...
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4 mr-2" />
                  Archivar
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Dialog: Confirmar archivado masivo */}
      <Dialog open={confirmBulkDelete} onOpenChange={setConfirmBulkDelete}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive-text" />
              Archivar {selectedIds.length} {selectedIds.length === 1 ? "organización" : "organizaciones"}
            </DialogTitle>
            <DialogDescription>
              Estás por archivar {selectedIds.length} organización{selectedIds.length > 1 ? "es" : ""}: sus
              usuarios pierden el acceso y se cancela su débito automático. Los datos se conservan: las
              encontrás con el filtro &quot;Archivadas&quot; y cada una se puede restaurar desde su detalle.
            </DialogDescription>
          </DialogHeader>
          <TalleresElegidos orgs={elegidos} />
          <div className="flex gap-3 justify-end pt-2">
            <Button variant="outline" onClick={() => setConfirmBulkDelete(false)} disabled={bulkLoading}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleBulkDelete} disabled={bulkLoading}>
              {bulkLoading ? (
                <>
                  <AroCarga className="h-4 w-4 mr-2" />
                  Archivando...
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4 mr-2" />
                  Archivar {selectedIds.length}
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}

"use client"

import { useState, useEffect, useCallback, useRef, useMemo } from "react"
import { todayInTimeZone } from "@/lib/timezone"
import { cuerpoLimites, finDeDiaPersonalizado, limitesAFormulario } from "@/lib/superadmin-suscripciones"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { PageShell } from "@/components/ui/page-shell"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { DataTable, Column } from "@/components/ui/data-table"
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  CreditCard,
  Eye,
  Download,
  Search,
  MoreHorizontal,
  Clock,
  XCircle,
  RefreshCw,
  Zap,
  History,
  CheckCircle,
  AlertTriangle,
  Activity,
  Settings2,
} from "lucide-react"
import { formatDate } from "@/lib/utils"
import type { CSVColumn } from "@/lib/csv-export"
import { exportarLista } from "@/lib/superadmin/exportar-lista"
import { useSuperadminFetch, useSuperadminMutation } from "@/hooks/use-superadmin-fetch"
import { useLastUpdated } from "@/hooks/use-last-updated"
import { LastUpdated } from "@/components/superadmin/last-updated"
import { TalleresElegidos } from "@/components/superadmin/talleres-elegidos"
import { nombreDeProveedor } from "@/lib/superadmin/proveedores-de-pago"
import type { SubscriptionListItem } from "@/types/superadmin"
import { getEffectivePlanLabel, isEffectivelyPremium, isTrialExpired, isActiveExpired } from "@/lib/subscription-status"
import { toast } from "sonner"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

const PAGE_SIZE = 20

interface ExtendedSubscriptionItem extends SubscriptionListItem {
  hasRecentActivity?: boolean
}

const COLUMNAS_CSV: CSVColumn<ExtendedSubscriptionItem>[] = [
  { key: "organization.nombre", header: "organizacion" },
  { key: "organization.slug", header: "slug" },
  { key: "plans", header: "plan", transform: (_plan, sub) => getEffectivePlanLabel(sub) },
  { key: "status", header: "estado" },
  { key: "payment_provider", header: "proveedor_pago" },
  { key: "billing_period", header: "periodo" },
  { key: "trial_end", header: "vence_trial" },
  { key: "current_period_end", header: "vence_periodo" },
  { key: "cancel_at_period_end", header: "cancelacion_pendiente", transform: (v) => (v ? "Sí" : "No") },
  { key: "hasRecentActivity", header: "actividad_reciente", transform: (v) => (v ? "Sí" : "No") },
  { key: "created_at", header: "creado" },
]

interface SubsResponse {
  subscriptions: ExtendedSubscriptionItem[]
  total: number
  counts: {
    active: number
    trialing: number
    expiredTrials: number
    canceled: number
    past_due: number
  }
}

interface ResultadoLote {
  message: string
  successCount: number
  errorCount: number
  fallidas: string[]
}

interface HistoryEntry {
  id: string
  action: string
  previous_status: string | null
  new_status: string | null
  details: Record<string, unknown> | null
  performed_by: string | null
  created_at: string
}

export default function SuscripcionesPage() {
  const router = useRouter()
  const [subscriptions, setSubscriptions] = useState<ExtendedSubscriptionItem[]>([])
  const [statusFilter, setStatusFilter] = useState("")
  const [planFilter, setPlanFilter] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [searchInput, setSearchInput] = useState("")
  const [sortBy, setSortBy] = useState("created_at")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")
  const [page, setPage] = useState(1)
  const [exportando, setExportando] = useState(false)
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState({ active: 0, trialing: 0, expiredTrials: 0, past_due: 0, canceled: 0 })

  // Seleccion bulk
  const [selectedKeys, setSelectedIds] = useState<Set<string>>(new Set())
  // Solo cuentan los elegidos que se ven: los de otra página u otro filtro no entran en la acción.
  const elegidos = subscriptions.map((s) => s.organization).filter((org) => org && selectedKeys.has(org.id))
  const selectedIds = new Set(elegidos.map((org) => org.id))

  // Modales
  const [cancelModal, setCancelModal] = useState<{ open: boolean; orgId: string; orgName: string }>({ open: false, orgId: "", orgName: "" })
  const [extendModal, setExtendModal] = useState<{ open: boolean; orgId: string; orgName: string }>({ open: false, orgId: "", orgName: "" })
  // idempotencyKey: una por apertura del diálogo; el doble clic o el reintento no renuevan dos veces.
  const [renewModal, setRenewModal] = useState<{ open: boolean; orgId: string; orgName: string; idempotencyKey: string }>({ open: false, orgId: "", orgName: "", idempotencyKey: "" })
  const [historyModal, setHistoryModal] = useState<{ open: boolean; orgId: string; orgName: string }>({ open: false, orgId: "", orgName: "" })
  const [limitsModal, setLimitsModal] = useState<{ open: boolean; orgId: string; orgName: string }>({ open: false, orgId: "", orgName: "" })
  const [bulkModal, setBulkModal] = useState<{ open: boolean; action: string }>({ open: false, action: "" })

  // Form states
  const [cancelImmediate, setCancelImmediate] = useState(false)
  const [extendDias, setExtendDias] = useState("7")
  const [extendMotivo, setExtendMotivo] = useState("")
  const [renewPeriod, setRenewPeriod] = useState<"MONTHLY" | "YEARLY">("MONTHLY")
  const [renewCustomDate, setRenewCustomDate] = useState("")
  const [renewDays, setRenewDays] = useState("")
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([])
  const [errorHistorial, setErrorHistorial] = useState<unknown>(null)
  const [limitOverrides, setLimitOverrides] = useState({ limite_ordenes: "", limite_tecnicos: "", limite_clientes: "", limite_storage_mb: "", motivo: "" })
  // true cuando el diálogo muestra los overrides vigentes: recién ahí un campo vacío los borra.
  const [limitesCargados, setLimitesCargados] = useState(false)
  const limitesPedidoRef = useRef(0)
  const [bulkDias, setBulkDias] = useState("7")
  const [bulkMotivo, setBulkMotivo] = useState("")
  const [bulkPeriod, setBulkPeriod] = useState<"MONTHLY" | "YEARLY">("MONTHLY")

  const { data: leido, error, loading, fetchData } = useSuperadminFetch<SubsResponse>()
  const { mutate, loading: mutating } = useSuperadminMutation()
  const { mutate: mutarLote, loading: mutandoLote } = useSuperadminMutation<ResultadoLote>()
  const { formattedLastUpdated, markUpdated } = useLastUpdated()

  const filtros = useMemo<Record<string, string>>(
    () => ({
      sortBy,
      sortDir,
      ...(statusFilter && { status: statusFilter }),
      ...(planFilter && { plan: planFilter }),
      ...(dateFrom && { dateFrom }),
      ...(dateTo && { dateTo }),
      ...(searchQuery && { search: searchQuery }),
    }),
    [sortBy, sortDir, statusFilter, planFilter, dateFrom, dateTo, searchQuery]
  )

  const fetchSubscriptions = useCallback(async () => {
    const params = new URLSearchParams({ ...filtros, page: page.toString(), limit: PAGE_SIZE.toString() })

    const result = await fetchData(`/api/superadmin/subscriptions?${params}`)
    if (result) {
      setSubscriptions(result.subscriptions || [])
      setTotal(result.total || 0)
      if (result.counts) setCounts(result.counts)
      markUpdated()
    }
  }, [page, filtros, fetchData])

  useEffect(() => {
    fetchSubscriptions()
  }, [fetchSubscriptions])

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(searchInput)
      setPage(1)
    }, 400)
    return () => clearTimeout(timer)
  }, [searchInput])

  const handleSort = (column: string) => {
    if (sortBy === column) {
      setSortDir(sortDir === "asc" ? "desc" : "asc")
    } else {
      setSortBy(column)
      setSortDir("desc")
    }
    setPage(1)
  }

  const toggleSelect = (orgId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(orgId)) next.delete(orgId)
      else next.add(orgId)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (selectedIds.size === subscriptions.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(subscriptions.map((s) => s.organization?.id).filter(Boolean)))
    }
  }

  // === Acciones ===

  const handleCancel = async () => {
    await mutate("/api/superadmin/subscriptions/cancel", {
      method: "POST",
      body: { organizationId: cancelModal.orgId, immediate: cancelImmediate },
      successMessage: "Suscripción cancelada",
      onSuccess: () => {
        setCancelModal({ open: false, orgId: "", orgName: "" })
        setCancelImmediate(false)
        fetchSubscriptions()
      },
    })
  }

  const handleExtendTrial = async () => {
    await mutate("/api/superadmin/trial-extension", {
      method: "POST",
      body: { organizationId: extendModal.orgId, dias: Math.min(90, Math.max(1, parseInt(extendDias, 10) || 7)), motivo: extendMotivo || undefined },
      successMessage: "Trial extendido",
      onSuccess: () => {
        setExtendModal({ open: false, orgId: "", orgName: "" })
        setExtendDias("7")
        setExtendMotivo("")
        fetchSubscriptions()
      },
    })
  }

  const handleRenew = async () => {
    await mutate("/api/superadmin/subscriptions/renew", {
      method: "POST",
      body: {
        organizationId: renewModal.orgId,
        idempotencyKey: renewModal.idempotencyKey,
        billingPeriod: renewPeriod,
        ...(renewDays && !renewCustomDate && { days: parseInt(renewDays) }),
        // Hasta el final de ese día (Argentina), no hasta su medianoche UTC.
        ...(renewCustomDate && { customEndDate: finDeDiaPersonalizado(renewCustomDate) }),
      },
      successMessage: "Suscripción activada",
      onSuccess: () => {
        setRenewModal({ open: false, orgId: "", orgName: "", idempotencyKey: "" })
        setRenewCustomDate("")
        setRenewDays("")
        fetchSubscriptions()
      },
    })
  }

  const handleFetchHistory = async (orgId: string) => {
    setHistoryEntries([])
    setErrorHistorial(null)
    try {
      const url = `/api/superadmin/subscriptions/history?organizationId=${orgId}`
      const data: { history?: HistoryEntry[] } = await leerApi(url)
      setHistoryEntries(data.history || [])
    } catch (error) {
      setErrorHistorial(error)
    }
  }

  // Abre el diálogo con los overrides vigentes cargados: así "vacío" quiere
  // decir "usar el del plan" y guardar un campo no pisa a ciegas los otros.
  const abrirLimites = async (orgId: string, orgName: string) => {
    const pedido = ++limitesPedidoRef.current
    setLimitesCargados(false)
    setLimitOverrides(limitesAFormulario(null))
    setLimitsModal({ open: true, orgId, orgName })
    try {
      const res = await fetch(`/api/superadmin/organizations/${orgId}`)
      if (!res.ok) return
      const data = await res.json()
      if (pedido !== limitesPedidoRef.current) return
      setLimitOverrides(limitesAFormulario(data.limitOverrides))
      setLimitesCargados(true)
    } catch {
      // Sin los vigentes el diálogo igual sirve: los vacíos no borran nada.
    }
  }

  const handleSaveLimits = async () => {
    const body = cuerpoLimites(limitsModal.orgId, limitOverrides, limitesCargados)

    await mutate("/api/superadmin/subscriptions/limit-overrides", {
      method: "POST",
      body,
      successMessage: "Límites actualizados",
      onSuccess: () => {
        setLimitsModal({ open: false, orgId: "", orgName: "" })
        setLimitOverrides({ limite_ordenes: "", limite_tecnicos: "", limite_clientes: "", limite_storage_mb: "", motivo: "" })
      },
    })
  }

  const handleBulkAction = async () => {
    const orgIds = elegidos.map((org) => org.id)
    const body: Record<string, unknown> = { organizationIds: orgIds, action: bulkModal.action }

    if (bulkModal.action === "extend_trial") {
      body.dias = Math.min(90, Math.max(1, parseInt(bulkDias, 10) || 7))
      body.motivo = bulkMotivo || undefined
    } else if (bulkModal.action === "activate") {
      body.billingPeriod = bulkPeriod
    } else if (bulkModal.action === "cancel") {
      body.immediate = true
    }

    await mutarLote("/api/superadmin/subscriptions/bulk", {
      method: "POST",
      body,
      onSuccess: ({ message, successCount, errorCount, fallidas }) => {
        if (errorCount > 0) {
          const nombres = elegidos.filter((org) => fallidas.includes(org.id)).map((org) => org.nombre)
          const avisar = successCount > 0 ? toast.warning : toast.error
          avisar(message, { description: `No se pudo con: ${nombres.join(", ")}`, duration: 15000 })
        } else {
          toast.success(message)
        }
        setBulkModal({ open: false, action: "" })
        // Las que fallaron quedan elegidas para reintentar.
        setSelectedIds(new Set(fallidas))
        setBulkDias("7")
        setBulkMotivo("")
        fetchSubscriptions()
      },
    })
  }

  const handleExportCSV = async () => {
    setExportando(true)
    await exportarLista<ExtendedSubscriptionItem>({
      url: "/api/superadmin/subscriptions",
      filtros,
      campo: "subscriptions",
      columnas: COLUMNAS_CSV,
      archivo: "suscripciones",
    })
    setExportando(false)
  }

  const getStatusBadge = (sub: ExtendedSubscriptionItem) => {
    const now = new Date()
    switch (sub.status) {
      case "ACTIVE": {
        if (isActiveExpired(sub)) {
          return <Badge variant="destructive">Vencida</Badge>
        }
        return <Badge variant="default">Activa</Badge>
      }
      case "TRIALING": {
        if (sub.trial_end) {
          const trialEnd = new Date(sub.trial_end)
          const daysLeft = Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
          if (daysLeft <= 0) return <Badge variant="destructive">Trial vencido</Badge>
          if (daysLeft <= 3) return <Badge variant="destructive">Trial · {daysLeft}d</Badge>
          if (daysLeft <= 7) return <Badge variant="secondary" className="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200">Trial · {daysLeft}d</Badge>
          return <Badge variant="secondary">Trial · {daysLeft}d</Badge>
        }
        return <Badge variant="secondary">Trial</Badge>
      }
      case "PAST_DUE":
        return <Badge variant="destructive">Pago vencido</Badge>
      case "CANCELED":
        return <Badge variant="destructive">Cancelada</Badge>
      default:
        return <Badge variant="secondary">{sub.status}</Badge>
    }
  }

  const getVencimiento = (sub: ExtendedSubscriptionItem) => {
    if (sub.status === "TRIALING" && sub.trial_end) return formatDate(sub.trial_end)
    if (sub.current_period_end) return formatDate(sub.current_period_end)
    return "-"
  }

  const columns: Column<ExtendedSubscriptionItem>[] = [
    {
      key: "select",
      header: "",
      render: (sub) => (
        <input
          aria-label={`Seleccionar ${sub.organization?.nombre ?? "organización"}`}
          type="checkbox"
          className="h-4 w-4 rounded border-input"
          checked={selectedIds.has(sub.organization?.id)}
          onChange={() => toggleSelect(sub.organization?.id)}
        />
      ),
    },
    {
      key: "organization",
      header: "Organización",
      render: (sub) => (
        <div className="flex items-center gap-2">
          <div>
            <div className="font-medium">{sub.organization?.nombre || "-"}</div>
            <div className="text-sm text-muted-foreground">{sub.organization?.slug}.stapp.com.ar</div>
          </div>
          {sub.hasRecentActivity === false && sub.status !== "CANCELED" && (
            <span title="Sin actividad en 7+ días" className="text-warning-text">
              <AlertTriangle className="h-3.5 w-3.5" />
            </span>
          )}
          {sub.hasRecentActivity === true && (
            <span title="Activa en últimos 7 días" className="text-success-text">
              <Activity className="h-3.5 w-3.5" />
            </span>
          )}
        </div>
      ),
    },
    {
      key: "plans",
      header: "Plan",
      render: (sub) => {
        const expired = isTrialExpired(sub) || isActiveExpired(sub)
        return (
          <Badge variant={isEffectivelyPremium(sub) ? "default" : expired ? "destructive" : "secondary"}>
            {getEffectivePlanLabel(sub)}
          </Badge>
        )
      },
    },
    {
      key: "status",
      header: "Estado",
      render: (sub) => (
        <div className="flex items-center gap-1.5">
          {getStatusBadge(sub)}
          {sub.cancel_at_period_end && <Badge variant="outline" className="text-xs">Cancela pronto</Badge>}
        </div>
      ),
    },
    {
      key: "payment_provider",
      header: "Pago",
      hideOnMobile: true,
      render: (sub) => {
        if (!sub.payment_provider) return <span className="text-muted-foreground">-</span>
        return <span className="text-sm">{nombreDeProveedor(sub.payment_provider)}</span>
      },
    },
    {
      key: "vencimiento",
      header: "Vence",
      render: (sub) => {
        const text = getVencimiento(sub)
        if (text === "-") return <span className="text-muted-foreground">-</span>
        const now = new Date()
        const dateStr = sub.status === "TRIALING" ? sub.trial_end : sub.current_period_end
        if (dateStr) {
          const date = new Date(dateStr)
          const daysLeft = Math.ceil((date.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
          if (daysLeft <= 0) return <span className="text-destructive-text font-medium">{text}</span>
          if (daysLeft <= 3) return <span className="text-destructive-text">{text}</span>
          if (daysLeft <= 7) return <span className="text-warning-text">{text}</span>
        }
        return text
      },
    },
    {
      key: "actions",
      header: "",
      render: (sub) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button aria-label="Más acciones" size="sm" variant="ghost"><MoreHorizontal className="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => router.push(`/superadmin/organizaciones/${sub.organization?.id}`)}>
              <Eye className="h-4 w-4 mr-2" /> Ver organización
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {(sub.status === "TRIALING" || sub.status === "CANCELED") && (
              <DropdownMenuItem onClick={() => setExtendModal({ open: true, orgId: sub.organization?.id, orgName: sub.organization?.nombre })}>
                <Clock className="h-4 w-4 mr-2" /> Extender trial
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => setRenewModal({ open: true, orgId: sub.organization?.id, orgName: sub.organization?.nombre, idempotencyKey: crypto.randomUUID() })}>
              <RefreshCw className="h-4 w-4 mr-2" /> {sub.status === "ACTIVE" ? "Extender suscripción" : "Activar Profesional"}
            </DropdownMenuItem>
            {sub.status !== "CANCELED" && (
              <DropdownMenuItem
                className="text-destructive-text"
                onClick={() => setCancelModal({ open: true, orgId: sub.organization?.id, orgName: sub.organization?.nombre })}
              >
                <XCircle className="h-4 w-4 mr-2" /> Cancelar suscripción
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => {
              setHistoryModal({ open: true, orgId: sub.organization?.id, orgName: sub.organization?.nombre })
              handleFetchHistory(sub.organization?.id)
            }}>
              <History className="h-4 w-4 mr-2" /> Ver historial
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => abrirLimites(sub.organization?.id, sub.organization?.nombre)}>
              <Settings2 className="h-4 w-4 mr-2" /> Override límites
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <PageShell
      title="Suscripciones"
      carga={{ que: "las suscripciones", error, conDatos: !!leido, onReintentar: fetchSubscriptions }}
      description="Gestioná todas las suscripciones del sistema"
      icon={CreditCard}
      meta={<LastUpdated formattedLastUpdated={formattedLastUpdated} onRefresh={fetchSubscriptions} loading={loading} />}
      actions={
        <Button variant="outline" onClick={handleExportCSV} disabled={subscriptions.length === 0 || exportando}>
          {exportando ? <AroCarga className="h-4 w-4 mr-2" /> : <Download className="h-4 w-4 mr-2" />} Exportar CSV
        </Button>
      }
    >

      {/* Stats */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-6">
        <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Activas</p><p className="text-2xl font-bold text-success-text">{counts.active}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">En trial</p><p className="text-2xl font-bold text-blue-600">{counts.trialing}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Trials vencidos</p><p className="text-2xl font-bold text-destructive-text">{counts.expiredTrials}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Pago vencido</p><p className="text-2xl font-bold text-destructive-text">{counts.past_due}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Canceladas</p><p className="text-2xl font-bold text-warning-text">{counts.canceled}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Total</p><p className="text-2xl font-bold">{counts.active + counts.trialing + counts.expiredTrials + counts.past_due + counts.canceled}</p></CardContent></Card>
      </div>

      {/* Bulk actions bar */}
      {selectedIds.size > 0 && (
        <Card>
          <CardContent className="p-3 flex items-center gap-3">
            <span className="text-sm font-medium">{selectedIds.size} {selectedIds.size === 1 ? "seleccionada" : "seleccionadas"}</span>
            <Button size="sm" variant="outline" onClick={() => setBulkModal({ open: true, action: "extend_trial" })}>
              <Clock className="h-4 w-4 mr-1" /> Extender trials
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBulkModal({ open: true, action: "activate" })}>
              <Zap className="h-4 w-4 mr-1" /> Activar Profesional
            </Button>
            <Button size="sm" variant="outline" className="text-destructive-text" onClick={() => setBulkModal({ open: true, action: "cancel" })}>
              <XCircle className="h-4 w-4 mr-1" /> Cancelar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>Deseleccionar</Button>
          </CardContent>
        </Card>
      )}

      {/* Filters + Table */}
      <Card>
        <CardHeader>
          <div className="flex flex-col lg:flex-row gap-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Buscar organización"
                placeholder="Buscar organización..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pl-9 w-[250px]"
              />
            </div>
            <Select value={statusFilter || "all"} onValueChange={(v) => { setStatusFilter(v === "all" ? "" : v); setPage(1) }}>
              <SelectTrigger aria-label="Estado" className="w-[180px]"><SelectValue placeholder="Todos los estados" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los estados</SelectItem>
                <SelectItem value="active">Activas</SelectItem>
                <SelectItem value="trialing">En prueba</SelectItem>
                <SelectItem value="past_due">Pago vencido</SelectItem>
                <SelectItem value="canceled">Canceladas</SelectItem>
              </SelectContent>
            </Select>
            <Select value={planFilter || "all"} onValueChange={(v) => { setPlanFilter(v === "all" ? "" : v); setPage(1) }}>
              <SelectTrigger aria-label="Plan" className="w-[150px]"><SelectValue placeholder="Todos los planes" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los planes</SelectItem>
                <SelectItem value="free">Free</SelectItem>
                <SelectItem value="premium">Profesional</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground whitespace-nowrap">Desde:</span>
              <Input aria-label="Desde" type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1) }} className="w-[160px]" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground whitespace-nowrap">Hasta:</span>
              <Input aria-label="Hasta" type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1) }} className="w-[160px]" />
            </div>
            {(dateFrom || dateTo || statusFilter || planFilter || searchQuery) && (
              <Button variant="ghost" onClick={() => { setDateFrom(""); setDateTo(""); setStatusFilter(""); setPlanFilter(""); setSearchInput(""); setSearchQuery(""); setPage(1) }}>
                Limpiar filtros
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            data={subscriptions}
            columns={columns}
            keyExtractor={(sub) => sub.id}
            loading={loading}
            emptyMessage="No se encontraron suscripciones"
            pagination={{ page, pageSize: PAGE_SIZE, total, onPageChange: setPage }}
          />
        </CardContent>
      </Card>

      {/* === MODALES === */}

      {/* Modal: Cancelar */}
      <Dialog open={cancelModal.open} onOpenChange={(open) => setCancelModal((p) => ({ ...p, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancelar suscripción</DialogTitle>
            <DialogDescription>
              Cancelar la suscripción de {cancelModal.orgName}. También se cancela el débito
              automático en MercadoPago o Creem, si tiene uno.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-center gap-3 p-3 rounded-lg bg-muted">
              <input type="checkbox" className="h-4 w-4 rounded" checked={cancelImmediate} onChange={(e) => setCancelImmediate(e.target.checked)} id="immediate" />
              <div>
                <Label htmlFor="immediate" className="font-medium">Cancelación inmediata</Label>
                <p className="text-sm text-muted-foreground">Si no se marca, se cancelará al final del período actual</p>
              </div>
            </div>
            {cancelImmediate && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950 text-destructive-text text-sm">
                La organización va a perder el acceso al plan Profesional de inmediato.
              </div>
            )}
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => setCancelModal({ open: false, orgId: "", orgName: "" })} disabled={mutating}>Volver</Button>
              <Button variant="destructive" onClick={handleCancel} disabled={mutating}>
                {mutating ? <AroCarga className="h-4 w-4 mr-2" /> : <XCircle className="h-4 w-4 mr-2" />}
                Cancelar suscripción
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: Extender trial */}
      <Dialog open={extendModal.open} onOpenChange={(open) => setExtendModal((p) => ({ ...p, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Extender trial</DialogTitle>
            <DialogDescription>Extender el período de prueba de {extendModal.orgName}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="suscripciones-dias-a-extender">Días a extender</Label>
              <Input id="suscripciones-dias-a-extender" type="number" min={1} max={90} value={extendDias} onChange={(e) => setExtendDias(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="suscripciones-motivo">Motivo (opcional)</Label>
              <Textarea id="suscripciones-motivo" value={extendMotivo} onChange={(e) => setExtendMotivo(e.target.value)} placeholder="Ej: Usuario pidió más tiempo para evaluar" rows={2} />
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => setExtendModal({ open: false, orgId: "", orgName: "" })} disabled={mutating}>Cancelar</Button>
              <Button onClick={handleExtendTrial} disabled={mutating}>
                {mutating ? <AroCarga className="h-4 w-4 mr-2" /> : <Clock className="h-4 w-4 mr-2" />}
                Extender {extendDias} días
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: Renovar / Activar */}
      <Dialog open={renewModal.open} onOpenChange={(open) => setRenewModal((p) => ({ ...p, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Activar o renovar Profesional</DialogTitle>
            <DialogDescription>{renewModal.orgName}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="suscripciones-periodo-de-facturacion">Período de facturación</Label>
              <Select value={renewPeriod} onValueChange={(v) => setRenewPeriod(v as "MONTHLY" | "YEARLY")} disabled={!!renewDays || !!renewCustomDate}>
                <SelectTrigger id="suscripciones-periodo-de-facturacion"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="MONTHLY">Mensual (1 mes)</SelectItem>
                  <SelectItem value="YEARLY">Anual (12 meses)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="suscripciones-extender-por-dias-exactos">Extender por días exactos</Label>
              <Input
                id="suscripciones-extender-por-dias-exactos"
                type="number"
                min={1}
                max={3650}
                placeholder="Ej: 30"
                value={renewDays}
                onChange={(e) => { setRenewDays(e.target.value); if (e.target.value) setRenewCustomDate("") }}
              />
              {renewDays && <p className="text-xs text-muted-foreground">Se extiende desde la fecha de vencimiento actual (o desde hoy si ya venció)</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="suscripciones-o-fecha-de-fin-personalizada">O fecha de fin personalizada</Label>
              <Input id="suscripciones-o-fecha-de-fin-personalizada" type="date" value={renewCustomDate} onChange={(e) => { setRenewCustomDate(e.target.value); if (e.target.value) setRenewDays("") }} min={todayInTimeZone()} />
              {renewCustomDate && <p className="text-xs text-muted-foreground">La fecha personalizada tiene prioridad sobre el período</p>}
            </div>
            <div className="p-3 rounded-lg bg-muted text-sm text-muted-foreground">
              Se activará sin proceso de pago. El admin de la org será notificado.
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => { setRenewModal({ open: false, orgId: "", orgName: "", idempotencyKey: "" }); setRenewCustomDate(""); setRenewDays("") }} disabled={mutating}>Cancelar</Button>
              <Button onClick={handleRenew} disabled={mutating}>
                {mutating ? <AroCarga className="h-4 w-4 mr-2" /> : <RefreshCw className="h-4 w-4 mr-2" />}
                Activar
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: Historial */}
      <Dialog open={historyModal.open} onOpenChange={(open) => setHistoryModal((p) => ({ ...p, open }))}>
        <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Historial de suscripción</DialogTitle>
            <DialogDescription>{historyModal.orgName}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {errorHistorial ? (
              <ErrorDeCarga
                que="el historial"
                error={errorHistorial}
                onReintentar={() => handleFetchHistory(historyModal.orgId)}
              />
            ) : historyEntries.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">Sin historial registrado</p>
            ) : (
              historyEntries.map((entry) => (
                <div key={entry.id} className="border rounded-lg p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <Badge variant="outline">{entry.action}</Badge>
                    <span className="text-xs text-muted-foreground">{formatDate(entry.created_at)}</span>
                  </div>
                  {entry.previous_status && entry.new_status && (
                    <p className="text-sm">{entry.previous_status} → {entry.new_status}</p>
                  )}
                  {entry.performed_by && <p className="text-xs text-muted-foreground">Por: {entry.performed_by}</p>}
                  {entry.details && (
                    <pre className="text-xs bg-muted p-2 rounded overflow-x-auto">{JSON.stringify(entry.details, null, 2)}</pre>
                  )}
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: Override límites */}
      <Dialog open={limitsModal.open} onOpenChange={(open) => setLimitsModal((p) => ({ ...p, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Límites personalizados</DialogTitle>
            <DialogDescription>Override de límites del plan para {limitsModal.orgName}. Dejar vacío para usar los del plan.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="suscripciones-ordenes-mes" className="text-xs">Órdenes/mes</Label>
                <Input id="suscripciones-ordenes-mes" type="number" placeholder="Plan default" value={limitOverrides.limite_ordenes} onChange={(e) => setLimitOverrides((p) => ({ ...p, limite_ordenes: e.target.value }))} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="suscripciones-tecnicos" className="text-xs">Técnicos</Label>
                <Input id="suscripciones-tecnicos" type="number" placeholder="Plan default" value={limitOverrides.limite_tecnicos} onChange={(e) => setLimitOverrides((p) => ({ ...p, limite_tecnicos: e.target.value }))} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="suscripciones-clientes" className="text-xs">Clientes</Label>
                <Input id="suscripciones-clientes" type="number" placeholder="Plan default" value={limitOverrides.limite_clientes} onChange={(e) => setLimitOverrides((p) => ({ ...p, limite_clientes: e.target.value }))} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="suscripciones-storage" className="text-xs">Storage (MB)</Label>
                <Input id="suscripciones-storage" type="number" placeholder="Plan default" value={limitOverrides.limite_storage_mb} onChange={(e) => setLimitOverrides((p) => ({ ...p, limite_storage_mb: e.target.value }))} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="suscripciones-motivo-2" className="text-xs">Motivo</Label>
              <Input id="suscripciones-motivo-2" placeholder="Ej: Cliente enterprise con necesidades especiales" value={limitOverrides.motivo} onChange={(e) => setLimitOverrides((p) => ({ ...p, motivo: e.target.value }))} />
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => setLimitsModal({ open: false, orgId: "", orgName: "" })} disabled={mutating}>Cancelar</Button>
              <Button onClick={handleSaveLimits} disabled={mutating}>
                {mutating ? <AroCarga className="h-4 w-4 mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
                Guardar límites
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal: Bulk action */}
      <Dialog open={bulkModal.open} onOpenChange={(open) => setBulkModal((p) => ({ ...p, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Acción masiva: {bulkModal.action === "extend_trial" ? "Extender trials" : bulkModal.action === "activate" ? "Activar Profesional" : "Cancelar"}
            </DialogTitle>
            <DialogDescription>
              {selectedIds.size === 1 ? "1 organización seleccionada" : `${selectedIds.size} organizaciones seleccionadas`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <TalleresElegidos orgs={elegidos} />
            {bulkModal.action === "extend_trial" && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="suscripciones-dias-a-extender-2">Días a extender</Label>
                  <Input id="suscripciones-dias-a-extender-2" type="number" min={1} max={90} value={bulkDias} onChange={(e) => setBulkDias(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="suscripciones-motivo-3">Motivo (opcional)</Label>
                  <Textarea id="suscripciones-motivo-3" value={bulkMotivo} onChange={(e) => setBulkMotivo(e.target.value)} rows={2} />
                </div>
              </>
            )}
            {bulkModal.action === "activate" && (
              <div className="space-y-2">
                <Label htmlFor="suscripciones-periodo">Período</Label>
                <Select value={bulkPeriod} onValueChange={(v) => setBulkPeriod(v as "MONTHLY" | "YEARLY")}>
                  <SelectTrigger id="suscripciones-periodo"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MONTHLY">Mensual</SelectItem>
                    <SelectItem value="YEARLY">Anual</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {bulkModal.action === "cancel" && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950 text-destructive-text text-sm">
                Pierden el plan Profesional en el momento, aunque tengan días pagos, y se corta su débito automático.
                El débito no se puede reactivar desde acá.
              </div>
            )}
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => setBulkModal({ open: false, action: "" })} disabled={mutandoLote}>Cancelar</Button>
              <Button onClick={handleBulkAction} disabled={mutandoLote} variant={bulkModal.action === "cancel" ? "destructive" : "default"}>
                {mutandoLote ? <AroCarga className="h-4 w-4 mr-2" /> : null}
                Ejecutar ({selectedIds.size})
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}

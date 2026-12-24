"use client"

import { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Plus, Search, Edit, Trash2, Percent, LayoutList, Upload } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SelectorMoneda } from "@/components/moneda/selector-moneda"
import { PrecioEnMoneda } from "@/components/moneda/precio-en-moneda"
import { EquivalenteLocal } from "@/components/moneda/equivalente-local"
import { DialogoCambioMoneda } from "@/components/moneda/dialogo-cambio-moneda"
import { useMoneda } from "@/hooks/use-moneda"
import { convertirPrecioCatalogo, cotizacionDe, type MonedaCatalogo } from "@/lib/currency/catalogo"
import { unidadRedondeo } from "@/lib/currency/convert"
import { useModal } from "@/contexts/modal-context"
import { AjustePreciosDialog } from "@/components/servicios/ajuste-precios-dialog"
import { PlantillaDialog } from "@/components/servicios/plantilla-dialog"
import { ImportModal } from "@/components/import/import-modal"
import { formatDate } from "@/lib/utils"
import { categoriasDe, filtrarServicios, SIN_CATEGORIA, type EstadoFiltro } from "@/lib/servicios/filtrar-servicios"
import { formatearDuracion, siguienteCodigo } from "@/lib/servicios/codigo-y-duracion"
import { VariantesEditor, type VarianteDraft } from "@/components/servicios/variantes-editor"
import { variantesSchema, type VarianteServicio } from "@/lib/servicios/variantes"
import { parseMonto } from "@/lib/parse-money"
import { pedirApi } from "@/lib/pedir-api"
import { MoneyInput } from "@/components/ui/money-input"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { STAppSpinner } from "@/components/shared/stapp-spinner"

interface Servicio {
  id: string
  codigo: string
  nombre: string
  descripcion: string | null
  categoria: string | null
  precio: number
  duracionEstimadaMin: number | null
  activo: boolean
  moneda: MonedaCatalogo
  /** Precios por modelo (migración 448); vacía = precio único. */
  variantes: VarianteServicio[]
  /** Órdenes en las que se usó y fecha del último uso (migración 439); ausente si la API no lo pudo calcular. */
  uso?: { ordenes: number; ultimoUso: string | null }
}

interface ServicioFormState {
  codigo: string
  nombre: string
  descripcion: string
  categoria: string
  precio: number
  duracionEstimadaMin: number | null
  activo: boolean
  moneda: MonedaCatalogo
  variantes: VarianteDraft[]
}

const emptyForm: ServicioFormState = {
  codigo: "",
  nombre: "",
  descripcion: "",
  categoria: "",
  precio: 0,
  duracionEstimadaMin: null,
  activo: true,
  moneda: null,
  variantes: [],
}

export function ServiciosClient() {
  const { config: configMoneda, tipoCambio } = useMoneda()
  const { confirm, alert } = useModal()

  const [servicios, setServicios] = useState<Servicio[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [form, setForm] = useState<ServicioFormState>(emptyForm)
  /** null = campo vacío: se guarda como 0, pero no se muestra un 0 que nadie escribió. */
  const [precioCampo, setPrecioCampo] = useState<number | null>(null)
  const [precioInvalido, setPrecioInvalido] = useState(false)
  const [errorCarga, setErrorCarga] = useState<unknown>(null)
  const [duracionDraft, setDuracionDraft] = useState("")
  /** Currency filter: "" all, "local" or "divisa". Applied here, not in the API, so the list
   *  always holds the whole catalog (the suggested code must see every existing one). */
  const [monedaFiltro, setMonedaFiltro] = useState<"" | "local" | "divisa">("")
  // The currency the service was saved with: the PUT only sends the currency when it changed.
  const monedaGuardada = useRef<MonedaCatalogo>(null)
  const [monedaPedida, setMonedaPedida] = useState<{ a: MonedaCatalogo } | null>(null)
  /** Clave normalizada de la categoría (ver lib/servicios/filtrar-servicios), "" = todas. */
  const [categoriaFiltro, setCategoriaFiltro] = useState("")
  const [estadoFiltro, setEstadoFiltro] = useState<EstadoFiltro>("todos")
  const [ajusteAbierto, setAjusteAbierto] = useState(false)
  const [plantillaAbierta, setPlantillaAbierta] = useState(false)
  const [importarAbierto, setImportarAbierto] = useState(false)
  const [usoDisponible, setUsoDisponible] = useState(false)
  const [orden, setOrden] = useState<"nombre" | "uso">("nombre")

  const fetchServicios = async () => {
    try {
      // incluirInactivos: esta pantalla administra el catalogo completo, a
      // diferencia del selector de la orden que solo debe ofrecer activos.
      const res = await pedirApi(
        "/api/servicios?incluirInactivos=true&incluirUso=true",
        { cache: "no-store" },
        "No pudimos cargar los servicios."
      )
      const data = await res.json()
      setServicios(data.servicios ?? [])
      setUsoDisponible(data.usoDisponible === true)
      setErrorCarga(null)
    } catch (error) {
      setErrorCarga(error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchServicios()
  }, [])

  const resetForm = () => {
    setForm(emptyForm)
    setPrecioCampo(null)
    setPrecioInvalido(false)
    setDuracionDraft("")
    setEditingId(null)
    setMonedaPedida(null)
    monedaGuardada.current = null
  }

  const handleOpenCreate = () => {
    resetForm()
    setForm({ ...emptyForm, codigo: siguienteCodigo(servicios.map((s) => s.codigo)) })
    setShowForm(true)
  }

  const handleOpenEdit = (servicio: Servicio) => {
    setForm({
      codigo: servicio.codigo,
      nombre: servicio.nombre,
      descripcion: servicio.descripcion || "",
      categoria: servicio.categoria || "",
      precio: servicio.precio,
      duracionEstimadaMin: servicio.duracionEstimadaMin,
      activo: servicio.activo,
      moneda: servicio.moneda ?? null,
      variantes: (servicio.variantes ?? []).map((v) => ({ nombre: v.nombre, precio: String(v.precio) })),
    })
    monedaGuardada.current = servicio.moneda ?? null
    setPrecioCampo(servicio.precio)
    setPrecioInvalido(false)
    setDuracionDraft(servicio.duracionEstimadaMin != null ? String(servicio.duracionEstimadaMin) : "")
    setEditingId(servicio.id)
    setShowForm(true)
  }

  const handleCancelForm = () => {
    setShowForm(false)
    resetForm()
  }

  const handleSave = async () => {
    if (!form.codigo.trim() || !form.nombre.trim() || form.precio < 0) {
      await alert({
        title: "Datos incompletos",
        description: "Completá código, nombre y precio",
        variant: "warning",
      })
      return
    }

    if (precioInvalido) {
      await alert({ title: "Revisá el precio", description: "No se entiende el precio que escribiste.", variant: "warning" })
      return
    }

    // Filas vacías se ignoran; una fila a medio completar se avisa en vez de perderla.
    const filas = form.variantes.filter((v) => v.nombre.trim() || v.precio.trim())
    const incompleta = filas.find((v) => !v.nombre.trim() || parseMonto(v.precio) === null || parseMonto(v.precio)! < 0)
    if (incompleta) {
      await alert({
        title: "Variante incompleta",
        description: `Revisá la variante "${incompleta.nombre.trim() || "sin nombre"}": necesita un nombre y un precio válido.`,
        variant: "warning",
      })
      return
    }
    const variantes = variantesSchema.safeParse(
      filas.map((v) => ({ nombre: v.nombre.trim(), precio: parseMonto(v.precio)! }))
    )
    if (!variantes.success) {
      await alert({ title: "Revisá las variantes", description: variantes.error.issues[0].message, variant: "warning" })
      return
    }

    setSaving(true)
    try {
      const payload = {
        codigo: form.codigo.trim(),
        nombre: form.nombre.trim(),
        descripcion: form.descripcion.trim() || null,
        categoria: form.categoria.trim() || null,
        precio: form.precio,
        duracionEstimadaMin: form.duracionEstimadaMin,
        activo: form.activo,
        // POST always says it (null = local); PUT only when it changed, so an edit never touches it.
        moneda: !editingId || form.moneda !== monedaGuardada.current ? form.moneda : undefined,
        variantes: variantes.data,
      }

      const res = await fetch(editingId ? `/api/servicios/${editingId}` : "/api/servicios", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (res.ok) {
        // Esperamos el refetch antes de cerrar el formulario: si no, la lista
        // muestra brevemente el estado anterior sin ningun indicador de carga,
        // lo que invita a reintentar y crear un servicio duplicado.
        await fetchServicios()
        handleCancelForm()
      } else {
        const error = await res.json()
        await alert({
          title: "Error",
          description: error.error || "Error al guardar el servicio",
          variant: "error",
        })
      }
    } catch (error) {
      console.error("Error saving servicio:", error)
      await alert({ title: "Error", description: "Error al guardar el servicio", variant: "error" })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (servicio: Servicio) => {
    const confirmed = await confirm({
      title: "Eliminar servicio",
      description:
        `"${servicio.nombre}" desaparece del catálogo y no se puede recuperar desde la app. ` +
        "Las órdenes que ya lo usan conservan su nombre y precio." +
        (servicio.activo
          ? " Si solo querés dejar de ofrecerlo, desactivalo con el interruptor: se conserva y lo podés reactivar."
          : ""),
      confirmText: "Eliminar",
      variant: "danger",
    })
    if (!confirmed) return

    setDeletingId(servicio.id)
    try {
      const res = await fetch(`/api/servicios/${servicio.id}`, { method: "DELETE" })
      if (res.ok) {
        await fetchServicios()
      } else {
        const error = await res.json()
        await alert({
          title: "Error",
          description: error.error || "Error al eliminar el servicio",
          variant: "error",
        })
      }
    } catch (error) {
      console.error("Error deleting servicio:", error)
      await alert({ title: "Error", description: "Error al eliminar el servicio", variant: "error" })
    } finally {
      setDeletingId(null)
    }
  }

  const handleToggleActivo = async (servicio: Servicio, activo: boolean) => {
    setTogglingId(servicio.id)
    // Optimista: el interruptor responde al instante y vuelve atrás si falla.
    setServicios((prev) => prev.map((s) => (s.id === servicio.id ? { ...s, activo } : s)))
    try {
      const res = await fetch(`/api/servicios/${servicio.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activo }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error)
    } catch (error) {
      setServicios((prev) => prev.map((s) => (s.id === servicio.id ? { ...s, activo: servicio.activo } : s)))
      await alert({
        title: "Error",
        description: (error as Error).message || "No se pudo cambiar el estado del servicio",
        variant: "error",
      })
    } finally {
      setTogglingId(null)
    }
  }

  // --- Moneda del precio -----------------------------------------------------
  const cotizacionCambio =
    monedaPedida && configMoneda ? cotizacionDe(form.moneda ?? monedaPedida.a, configMoneda, tipoCambio ?? null) : null
  const pedirMoneda = (m: MonedaCatalogo) => {
    if (m === form.moneda) return
    if (form.precio > 0 || form.variantes.some((v) => (parseMonto(v.precio) ?? 0) > 0)) setMonedaPedida({ a: m })
    else setForm({ ...form, moneda: m })
  }
  const convertirMoneda = () => {
    if (!monedaPedida || !configMoneda || cotizacionCambio === null) return
    const unidad = unidadRedondeo(configMoneda.redondeoConversion, configMoneda.monedaLocal)
    const precio = convertirPrecioCatalogo(form.precio, form.moneda, monedaPedida.a, cotizacionCambio, unidad)
    // Las variantes están en la misma moneda que el servicio: se convierten juntas.
    const variantes = form.variantes.map((v) => {
      const monto = parseMonto(v.precio)
      if (monto === null) return v
      return { ...v, precio: String(convertirPrecioCatalogo(monto, form.moneda, monedaPedida.a, cotizacionCambio, unidad)) }
    })
    setForm({ ...form, precio, moneda: monedaPedida.a, variantes })
    setPrecioCampo(precio)
    setMonedaPedida(null)
  }
  const mantenerMoneda = () => {
    if (monedaPedida) setForm({ ...form, moneda: monedaPedida.a })
    setMonedaPedida(null)
  }
  // The filter shows with the feature on, or while some loaded service is priced in a foreign
  // currency (the feature may have been turned off since), or while the filter is in use.
  const mostrarFiltroMoneda =
    !!configMoneda && (configMoneda.habilitada || monedaFiltro !== "" || servicios.some((s) => (s.moneda ?? null) !== null))

  const categorias = categoriasDe(servicios)
  // Si la categoría elegida dejó de existir (se editó o se borró su último servicio), se ignora.
  const categoriaActiva = categorias.some((c) => c.clave === categoriaFiltro) ? categoriaFiltro : ""
  const visibles = filtrarServicios(servicios, { busqueda: search, categoria: categoriaActiva, estado: estadoFiltro }).filter(
    (s) =>
      monedaFiltro === "" ||
      (monedaFiltro === "local" ? (s.moneda ?? null) === null : (s.moneda ?? null) !== null)
  )
  if (usoDisponible && orden === "uso") {
    // Más usados primero; a igual uso, el de uso más reciente; después por nombre (el orden que trae la API).
    visibles.sort(
      (a, b) =>
        (b.uso?.ordenes ?? 0) - (a.uso?.ordenes ?? 0) ||
        (b.uso?.ultimoUso ?? "").localeCompare(a.uso?.ultimoUso ?? "")
    )
  }
  const hayFiltros = search.trim() !== "" || categoriaActiva !== "" || estadoFiltro !== "todos" || monedaFiltro !== ""
  const limpiarFiltros = () => {
    setSearch("")
    setCategoriaFiltro("")
    setEstadoFiltro("todos")
    setMonedaFiltro("")
  }

  const handlePlantillaCreada = async ({ creados, omitidos }: { creados: number; omitidos: number }) => {
    await fetchServicios()
    await alert({
      title: creados > 0 ? "Servicios creados" : "Sin cambios",
      description:
        (creados > 0 ? `Se crearon ${creados} ${creados === 1 ? "servicio" : "servicios"}.` : "No se creó ningún servicio.") +
        (omitidos > 0 ? ` ${omitidos} ya ${omitidos === 1 ? "estaba cargado" : "estaban cargados"} con el mismo nombre.` : ""),
      variant: creados > 0 ? "success" : "info",
    })
  }

  const handleAjusteAplicado = async ({ actualizados, fallidos }: { actualizados: number; fallidos: number }) => {
    await fetchServicios()
    if (fallidos > 0) {
      await alert({
        title: "Ajuste incompleto",
        description: `Se actualizaron ${actualizados} precios, pero ${fallidos} no se pudieron guardar. Revisá la lista antes de repetir el ajuste: los que ya cambiaron volverían a subir.`,
        variant: "warning",
      })
    } else {
      await alert({
        title: "Precios actualizados",
        description: `Se actualizaron ${actualizados} ${actualizados === 1 ? "precio" : "precios"}.`,
        variant: "success",
      })
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <STAppSpinner />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:items-center">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, código o categoría…"
            aria-label="Buscar servicios"
            className="pl-8"
          />
        </div>
        {categorias.length > 0 && (
          <Select value={categoriaActiva || "all"} onValueChange={(v) => setCategoriaFiltro(v === "all" ? "" : v)}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Categoría">
              <SelectValue placeholder="Todas las categorías" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las categorías</SelectItem>
              {categorias.map((c) => (
                <SelectItem key={c.clave} value={c.clave}>
                  {c.etiqueta} ({c.cantidad})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={estadoFiltro} onValueChange={(v) => setEstadoFiltro(v as EstadoFiltro)}>
          <SelectTrigger className="w-full sm:w-36" aria-label="Estado">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos</SelectItem>
            <SelectItem value="activos">Activos</SelectItem>
            <SelectItem value="inactivos">Inactivos</SelectItem>
          </SelectContent>
        </Select>
        {mostrarFiltroMoneda && configMoneda && (
          <Select value={monedaFiltro || "all"} onValueChange={(v) => setMonedaFiltro(v === "all" ? "" : (v as "local" | "divisa"))}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Moneda">
              <SelectValue placeholder="Todas las monedas" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las monedas</SelectItem>
              <SelectItem value="local">Moneda local</SelectItem>
              <SelectItem value="divisa">{configMoneda.monedaExtranjera}</SelectItem>
            </SelectContent>
          </Select>
        )}
        {usoDisponible && (
          <Select value={orden} onValueChange={(v) => setOrden(v as "nombre" | "uso")}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Ordenar">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="nombre">Por nombre</SelectItem>
              <SelectItem value="uso">Más usados</SelectItem>
            </SelectContent>
          </Select>
        )}
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Button variant="outline" onClick={() => setPlantillaAbierta(true)} className="flex-1 sm:flex-none">
            <LayoutList className="h-4 w-4 mr-2" />
            Desde plantilla
          </Button>
          <Button variant="outline" onClick={() => setImportarAbierto(true)} className="flex-1 sm:flex-none">
            <Upload className="h-4 w-4 mr-2" />
            Importar Excel
          </Button>
          <Button
            variant="outline"
            onClick={() => setAjusteAbierto(true)}
            // Con el formulario abierto, guardar después pisaría el precio recién ajustado.
            disabled={visibles.length === 0}
            className="flex-1 sm:flex-none"
          >
            <Percent className="h-4 w-4 mr-2" />
            Ajustar precios
          </Button>
          <Button onClick={handleOpenCreate} className="flex-1 sm:flex-none">
            <Plus className="h-4 w-4 mr-2" />
            Nuevo servicio
          </Button>
        </div>
      </div>

      {(servicios.length > 0 || hayFiltros) && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>
            {hayFiltros
              ? `Mostrando ${visibles.length} de ${servicios.length} servicios`
              : `${servicios.length} ${servicios.length === 1 ? "servicio" : "servicios"}`}
          </span>
          {hayFiltros && (
            <Button variant="link" size="sm" className="h-auto p-0" onClick={limpiarFiltros}>
              Limpiar filtros
            </Button>
          )}
        </div>
      )}

      <PlantillaDialog open={plantillaAbierta} onOpenChange={setPlantillaAbierta} onCreados={handlePlantillaCreada} />
      {importarAbierto && (
        <ImportModal
          entityType="SERVICIOS"
          onClose={() => setImportarAbierto(false)}
          onSuccess={() => {
            void fetchServicios()
          }}
        />
      )}

      <AjustePreciosDialog
        open={ajusteAbierto}
        onOpenChange={setAjusteAbierto}
        servicios={visibles}
        onAplicado={handleAjusteAplicado}
      />

      <Dialog
        open={showForm}
        onOpenChange={(open) => {
          if (!open && !saving) handleCancelForm()
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? "Editar servicio" : "Nuevo servicio"}</DialogTitle>
            <DialogDescription>
              {editingId ? "Los cambios no modifican las órdenes que ya tienen este servicio." : "Se agrega al catálogo del taller."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              handleSave()
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="servicio-codigo" className="text-xs">Código</Label>
                <Input
                  id="servicio-codigo"
                  placeholder="Ej: SRV-001"
                  value={form.codigo}
                  onChange={(e) => setForm({ ...form, codigo: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="servicio-nombre" className="text-xs">Nombre</Label>
                <Input
                  id="servicio-nombre"
                  autoFocus
                  placeholder="Ej: Instalación de Windows"
                  value={form.nombre}
                  onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="servicio-descripcion" className="text-xs">Descripción</Label>
              <Input
                id="servicio-descripcion"
                placeholder="Opcional"
                value={form.descripcion}
                onChange={(e) => setForm({ ...form, descripcion: e.target.value })}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="servicio-categoria" className="text-xs">Categoría</Label>
                <Input
                  id="servicio-categoria"
                  placeholder="Opcional"
                  list="servicios-categorias"
                  autoComplete="off"
                  value={form.categoria}
                  onChange={(e) => setForm({ ...form, categoria: e.target.value })}
                />
                {/* Sugiere las categorías existentes para no crear "Software" y "software" por separado. */}
                <datalist id="servicios-categorias">
                  {categorias
                    .filter((c) => c.clave !== SIN_CATEGORIA)
                    .map((c) => (
                      <option key={c.clave} value={c.etiqueta} />
                    ))}
                </datalist>
              </div>
              <div>
                <Label htmlFor="servicio-precio" className="text-xs">{form.variantes.length > 0 ? "Precio general" : "Precio"}</Label>
                <MoneyInput
                  id="servicio-precio"
                  value={precioCampo}
                  onValueChange={(monto, { invalido }) => {
                    setPrecioCampo(monto)
                    setPrecioInvalido(invalido)
                    setForm({ ...form, precio: monto ?? 0 })
                  }}
                />
                {form.moneda !== null && <EquivalenteLocal monto={form.precio} moneda={form.moneda} />}
              </div>
              <div>
                <Label htmlFor="servicio-duracion" className="text-xs">Duración estimada (min)</Label>
                <Input
                  id="servicio-duracion"
                  type="number"
                  min="1"
                  placeholder="Opcional"
                  value={duracionDraft}
                  onChange={(e) => {
                    const raw = e.target.value
                    setDuracionDraft(raw)
                    setForm({ ...form, duracionEstimadaMin: raw === "" ? null : parseInt(raw, 10) || null })
                  }}
                />
                {form.duracionEstimadaMin != null && form.duracionEstimadaMin >= 60 && (
                  <p className="text-xs text-muted-foreground mt-1">{formatearDuracion(form.duracionEstimadaMin)}</p>
                )}
              </div>
            </div>

            <div className="sm:w-1/3">
              <SelectorMoneda value={form.moneda} onChange={pedirMoneda} />
            </div>

            <VariantesEditor
              value={form.variantes}
              onChange={(variantes) => setForm({ ...form, variantes })}
              moneda={form.moneda}
            />

            <DialogoCambioMoneda
              open={monedaPedida !== null}
              de={form.moneda}
              a={monedaPedida?.a ?? null}
              puedeConvertir={cotizacionCambio !== null}
              onConvertir={convertirMoneda}
              onMantener={mantenerMoneda}
              onCancelar={() => setMonedaPedida(null)}
            />

            <div className="flex items-center justify-between pt-1">
              <Label htmlFor="servicio-activo">Activo</Label>
              <Switch
                id="servicio-activo"
                checked={form.activo}
                onCheckedChange={(checked) => setForm({ ...form, activo: checked })}
              />
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="ghost" onClick={handleCancelForm} disabled={saving}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Guardando…" : editingId ? "Guardar cambios" : "Crear servicio"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {errorCarga != null && servicios.length > 0 && (
        <ErrorDeCarga que="los servicios" error={errorCarga} conDatos onReintentar={fetchServicios} />
      )}

      {errorCarga != null && servicios.length === 0 ? (
        <ErrorDeCarga que="los servicios" error={errorCarga} onReintentar={fetchServicios} />
      ) : servicios.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground space-y-3">
            <p>Todavía no cargaste ningún servicio.</p>
            <div className="flex flex-col sm:flex-row gap-2 justify-center">
              <Button onClick={() => setPlantillaAbierta(true)}>
                <LayoutList className="h-4 w-4 mr-2" />
                Empezar con la plantilla de tu rubro
              </Button>
              <Button variant="outline" onClick={handleOpenCreate}>
                <Plus className="h-4 w-4 mr-2" />
                Cargar uno a mano
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : visibles.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground text-sm">
            No hay servicios que coincidan con los filtros.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {visibles.map((servicio) => (
            <div
              key={servicio.id}
              className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between p-3 border rounded-lg"
            >
              <div className="min-w-0">
                <div className="font-medium flex items-center gap-2 flex-wrap">
                  {servicio.nombre}
                  <span className="text-xs text-muted-foreground">{servicio.codigo}</span>
                  {servicio.categoria && (
                    <Badge variant="secondary" className="text-xs font-normal">
                      {servicio.categoria}
                    </Badge>
                  )}
                  {!servicio.activo && (
                    <Badge variant="outline" className="text-xs font-normal bg-muted">
                      Inactivo
                    </Badge>
                  )}
                </div>
                {servicio.descripcion && (
                  <div className="text-sm text-muted-foreground">{servicio.descripcion}</div>
                )}
                {servicio.duracionEstimadaMin != null && (
                  <div className="text-xs text-muted-foreground">
                    {formatearDuracion(servicio.duracionEstimadaMin)} estimados
                  </div>
                )}
                {servicio.uso && (
                  <div className="text-xs text-muted-foreground">
                    {servicio.uso.ordenes === 0
                      ? "Todavía no se usó en órdenes"
                      : `Usado en ${servicio.uso.ordenes} ${servicio.uso.ordenes === 1 ? "orden" : "órdenes"}` +
                        (servicio.uso.ultimoUso ? ` · último ${formatDate(servicio.uso.ultimoUso)}` : "")}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-3">
                <div className="mr-auto sm:mr-0 sm:text-right">
                  <div className="font-semibold whitespace-nowrap">
                    <PrecioEnMoneda monto={servicio.precio} moneda={servicio.moneda ?? null} />
                  </div>
                  <EquivalenteLocal monto={servicio.precio} moneda={servicio.moneda ?? null} />
                  {servicio.variantes?.length > 0 && <RangoVariantes servicio={servicio} />}
                </div>
                <Switch
                  checked={servicio.activo}
                  disabled={togglingId === servicio.id}
                  onCheckedChange={(checked) => handleToggleActivo(servicio, checked)}
                  aria-label={`${servicio.activo ? "Desactivar" : "Activar"} ${servicio.nombre}`}
                  title={servicio.activo ? "Activo: se ofrece en las órdenes" : "Inactivo: no se ofrece en las órdenes"}
                />
                <IconButton
                  label={`Editar ${servicio.nombre}`}
                  variant="ghost"
                  className="h-8 w-8"
                  onClick={() => handleOpenEdit(servicio)}
                >
                  <Edit className="h-4 w-4" />
                </IconButton>
                <IconButton
                  label={`Eliminar ${servicio.nombre}`}
                  variant="ghost"
                  className="h-8 w-8"
                  disabled={deletingId === servicio.id}
                  onClick={() => handleDelete(servicio)}
                >
                  <Trash2 className="h-4 w-4 text-destructive-text" />
                </IconButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** "12 modelos · $50.000 a $120.000" debajo del precio base. */
function RangoVariantes({ servicio }: { servicio: Servicio }) {
  const precios = servicio.variantes.map((v) => v.precio)
  const min = Math.min(...precios)
  const max = Math.max(...precios)
  const n = servicio.variantes.length
  return (
    <div className="text-xs text-muted-foreground whitespace-nowrap" title={servicio.variantes.map((v) => v.nombre).join(", ")}>
      {n} {n === 1 ? "modelo" : "modelos"} ·{" "}
      <PrecioEnMoneda monto={min} moneda={servicio.moneda ?? null} />
      {max !== min && (
        <>
          {" a "}
          <PrecioEnMoneda monto={max} moneda={servicio.moneda ?? null} />
        </>
      )}
    </div>
  )
}

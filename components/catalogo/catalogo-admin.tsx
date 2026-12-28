"use client"

import { useState, useEffect, useCallback } from "react"
import { useSearchParams } from "next/navigation"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Package, FolderTree, Store, BookMarked, Ticket, ShoppingCart, Eye, ShoppingBag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageShell } from "@/components/ui/page-shell"
import { toast } from "sonner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"
import type { CatalogoConfig } from "@/types/database"
import { CatalogoPreviewDialog } from "./catalogo-preview-dialog"
import { CatalogoItemsTab, type AccionItemsTab, type MetaCatalogo } from "./catalogo-items-tab"
import { CatalogoCategoriasTab } from "./catalogo-categorias-tab"
import { CatalogoCompartirTab } from "./catalogo-compartir-tab"
import { CatalogoCuponesTab } from "./catalogo-cupones-tab"
import { CatalogoCarritosAbandonadosTab } from "./catalogo-carritos-abandonados-tab"
import { CatalogoPedidosTab } from "./catalogo-pedidos-tab"
import { CatalogoEstadoCard } from "./catalogo-estado-card"
import { CatalogoPrimerosPasos, type PasoCatalogo } from "./catalogo-primeros-pasos"

const TABS = [
  { value: "items", label: "Productos", icon: Package },
  { value: "pedidos", label: "Pedidos", icon: ShoppingBag },
  { value: "categorias", label: "Categorías", icon: FolderTree },
  { value: "tienda", label: "Mi tienda", icon: Store },
  { value: "cupones", label: "Cupones", icon: Ticket },
  { value: "abandonados", label: "Carritos sin terminar", icon: ShoppingCart },
] as const

export function CatalogoAdmin() {
  // ?tab=pedidos&pedido=<id> llega desde la notificación de un pedido nuevo.
  const searchParams = useSearchParams()
  const tabInicial = searchParams.get("tab")
  const [tab, setTab] = useState<string>(TABS.some((t) => t.value === tabInicial) ? tabInicial! : "items")
  const pedidoDestacado = searchParams.get("pedido")
  const [pedidosNuevos, setPedidosNuevos] = useState(0)
  const [config, setConfig] = useState<CatalogoConfig | null>(null)
  const [errorConfig, setErrorConfig] = useState<unknown>(null)
  const [url, setUrl] = useState("")
  const [meta, setMeta] = useState<MetaCatalogo | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [publicando, setPublicando] = useState(false)
  const [accionItems, setAccionItems] = useState<AccionItemsTab | null>(null)

  const cargarConfig = useCallback(async () => {
    try {
      const d = await leerApi("/api/catalogo/config")
      if (d?.config?.slug) {
        setConfig(d.config)
        setUrl(d.url ?? "")
      }
      setErrorConfig(null)
    } catch (err) {
      setErrorConfig(err)
    }
  }, [])

  useEffect(() => {
    void cargarConfig()
    fetch("/api/catalogo/items/meta")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setMeta({ totalItems: d.totalItems ?? 0, sinImagenCount: d.sinImagenCount ?? 0 })
      })
      .catch(() => {})
    fetch("/api/catalogo/pedidos")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setPedidosNuevos(d.nuevos ?? 0)
      })
      .catch(() => {})
  }, [cargarConfig])

  const onConfigChange = useCallback((c: CatalogoConfig, u: string) => {
    setConfig(c)
    setUrl(u)
    setErrorConfig(null)
  }, [])

  const publicar = async () => {
    setPublicando(true)
    try {
      const res = await fetch("/api/catalogo/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activo: true }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.config) throw new Error(data?.error || "No se pudo publicar el catálogo")
      onConfigChange(data.config, data.url)
      toast.success("¡Catálogo publicado! Ya podés compartirlo.")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo publicar el catálogo")
    } finally {
      setPublicando(false)
    }
  }

  const irAItems = (tipo: AccionItemsTab["tipo"]) => {
    setTab("items")
    setAccionItems({ tipo, n: Date.now() })
  }

  // Sin urlAbsoluta (falta NEXT_PUBLIC_APP_URL) se arma con el origen actual.
  const urlPublica = config
    ? url.startsWith("http")
      ? url
      : `${typeof window !== "undefined" ? window.location.origin : ""}/catalogo/${config.slug}`
    : ""

  const pasos: PasoCatalogo[] =
    config && meta
      ? [
          {
            id: "productos",
            titulo: "Cargá tus productos o servicios",
            ayuda: "Creá uno nuevo o traelos de tu inventario en un toque.",
            hecho: meta.totalItems > 0,
            accion: "Cargar",
            onAccion: () => irAItems("crear"),
          },
          {
            id: "fotos",
            titulo: "Sumales fotos",
            ayuda:
              meta.sinImagenCount > 0
                ? `${meta.sinImagenCount} todavía no ${meta.sinImagenCount === 1 ? "tiene" : "tienen"} foto. Podés sacarla con el celular.`
                : "Los productos con foto reciben más pedidos.",
            hecho: meta.totalItems > 0 && meta.sinImagenCount === 0,
            accion: "Agregar fotos",
            onAccion: () => irAItems(meta.totalItems > 0 ? "sinFoto" : "crear"),
          },
          {
            id: "whatsapp",
            titulo: "Cargá tu WhatsApp para recibir pedidos",
            ayuda: "Los pedidos del catálogo te llegan a ese número.",
            hecho: !!config.whatsapp,
            accion: "Cargar",
            onAccion: () => setTab("tienda"),
          },
          {
            id: "portada",
            titulo: "Elegí una foto de portada",
            ayuda: "Es lo primero que ven tus clientes al entrar.",
            hecho: !!config.banner_url,
            accion: "Elegir",
            onAccion: () => setTab("tienda"),
          },
          {
            id: "publicar",
            titulo: "Publicá el catálogo y compartilo",
            ayuda: "Mandá el link por WhatsApp o pegá el código QR en tu local.",
            hecho: config.activo,
            accion: "Publicar",
            onAccion: publicar,
          },
        ]
      : []

  return (
    <PageShell
      title="Catálogo público"
      description="Tu vidriera online: mostrá tus productos y servicios y recibí pedidos de tus clientes."
      icon={BookMarked}
      actions={
        <Button
          variant="outline"
          className="gap-1.5 shrink-0"
          disabled={!config}
          onClick={() => setPreviewOpen(true)}
          aria-label="Vista previa"
        >
          <Eye className="h-4 w-4" />
          <span className="hidden sm:inline">Vista previa</span>
        </Button>
      }
    >
      <div className="space-y-4">
        {errorConfig != null && !config && tab !== "tienda" && (
          <ErrorDeCarga que="el estado del catálogo" error={errorConfig} onReintentar={cargarConfig} />
        )}

        {config && (
          <CatalogoEstadoCard
            url={urlPublica}
            slug={config.slug}
            titulo={config.titulo}
            activo={config.activo}
            tieneProductos={(meta?.totalItems ?? 0) > 0}
            publicando={publicando}
            onPublicar={publicar}
          />
        )}

        <CatalogoPrimerosPasos pasos={pasos} />

        <Tabs value={tab} onValueChange={setTab}>
          {/* En el celular las pestañas se deslizan: antes eran solo íconos sin texto. */}
          <div className="overflow-x-auto">
            <TabsList className="inline-flex w-max">
              {TABS.map(({ value, label, icon: Icon }) => (
                <TabsTrigger key={value} value={value} className="gap-2">
                  <Icon className="h-4 w-4" />
                  {label}
                  {value === "pedidos" && pedidosNuevos > 0 && (
                    <span
                      className="ml-0.5 rounded-full bg-primary px-1.5 text-xs font-semibold leading-5 text-primary-foreground tabular-nums"
                      aria-label={`${pedidosNuevos} ${pedidosNuevos === 1 ? "pedido nuevo" : "pedidos nuevos"}`}
                    >
                      {pedidosNuevos}
                    </span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          <TabsContent value="items" className="mt-4">
            <CatalogoItemsTab
              accion={accionItems}
              onMeta={setMeta}
              catalogoUrl={config?.activo ? urlPublica : null}
            />
          </TabsContent>
          <TabsContent value="pedidos" className="mt-4">
            <CatalogoPedidosTab onNuevos={setPedidosNuevos} destacadoId={pedidoDestacado} />
          </TabsContent>
          <TabsContent value="categorias" className="mt-4">
            <CatalogoCategoriasTab />
          </TabsContent>
          <TabsContent value="tienda" className="mt-4">
            <CatalogoCompartirTab onConfigChange={onConfigChange} activoExterno={config?.activo} />
          </TabsContent>
          <TabsContent value="cupones" className="mt-4">
            <CatalogoCuponesTab />
          </TabsContent>
          <TabsContent value="abandonados" className="mt-4">
            <CatalogoCarritosAbandonadosTab urlPublica={urlPublica} />
          </TabsContent>
        </Tabs>
      </div>

      {config && (
        <CatalogoPreviewDialog
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          slug={config.slug}
          activo={config.activo}
        />
      )}
    </PageShell>
  )
}

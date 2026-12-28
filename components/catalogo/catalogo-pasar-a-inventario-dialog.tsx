"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { InventarioForm, type ItemGuardado } from "@/components/inventario/inventario-form"
import type { CatalogoItem } from "@/types/database"
import { AroCarga } from "@/components/ui/spinner"
import { ErrorDeCarga } from "@/components/ui/error-de-carga"
import { leerApi } from "@/lib/pedir-api"

interface Props {
  /** The catalog product to pass; null = closed. */
  item: CatalogoItem | null
  onClose: () => void
  /** The product is now in inventory and linked. */
  onDone: () => void
}

type Estado =
  | { paso: "revisando" }
  | { paso: "error"; error: unknown }
  | { paso: "con-variantes"; cantidad: number }
  | { paso: "form" }
  /** Created in inventory, but linking the catalog item failed: retry only the link. */
  | { paso: "sin-vincular"; guardado: ItemGuardado; error: string }

/**
 * Pasa un producto que se cargó directo en el catálogo a Inventario.
 *
 * Es el alta de inventario de siempre (código, categoría, depósito, costo...) con
 * el nombre, el precio y el stock del catálogo ya cargados. Al guardar, el ítem
 * del catálogo queda vinculado: desde ahí su stock es el de inventario (el
 * servidor borra el del catálogo) y el producto se puede vender en el POS.
 *
 * El llamador lo monta con `key` por producto: el estado es de un solo producto.
 *
 * Un producto con variantes en el catálogo no se pasa: cada variante tiene su
 * propio stock y precio, y un solo producto de inventario los mezclaría.
 */
export function CatalogoPasarAInventarioDialog({ item, onClose, onDone }: Props) {
  const [estado, setEstado] = useState<Estado>({ paso: "revisando" })
  const [vinculando, setVinculando] = useState(false)
  const [intento, setIntento] = useState(0)

  useEffect(() => {
    if (!item) return
    // Cada producto monta su propio diálogo (el llamador le pone `key`), así que
    // el estado arranca en "revisando" sin resetearlo acá.
    let cancelado = false
    leerApi(`/api/catalogo/items/${item.id}/variantes`)
      .then((data: { variantes?: Array<{ activo?: boolean }> }) => {
        if (cancelado) return
        const activas = (data.variantes ?? []).filter((v) => v.activo !== false).length
        setEstado(activas > 0 ? { paso: "con-variantes", cantidad: activas } : { paso: "form" })
      })
      .catch((error) => {
        // Sin saber si tiene variantes no se sigue: se mezclarían en un solo producto.
        if (!cancelado) setEstado({ paso: "error", error })
      })
    return () => {
      cancelado = true
    }
  }, [item, intento])

  const vincular = async (guardado: ItemGuardado) => {
    if (!item) return
    setVinculando(true)
    try {
      const res = await fetch(`/api/catalogo/items/${item.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inventario_id: guardado.id }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setEstado({ paso: "sin-vincular", guardado, error: data.error || "No se pudo vincular" })
        return
      }
      toast.success(`"${guardado.nombre}" ya está en Inventario y se puede vender en el POS`)
      onDone()
    } catch {
      setEstado({ paso: "sin-vincular", guardado, error: "No se pudo vincular" })
    } finally {
      setVinculando(false)
    }
  }

  const precio = item?.precio == null ? 0 : Number(item.precio)

  return (
    <Dialog open={item !== null} onOpenChange={(open) => !open && !vinculando && onClose()}>
      <DialogContent
        className={estado.paso === "form" ? "max-w-3xl max-h-[90vh] overflow-y-auto p-0" : "max-w-md"}
        // El alta de inventario trae su propio encabezado con la X de cerrar.
        hideClose={estado.paso === "form"}
      >
        {(estado.paso === "revisando" || estado.paso === "error" || estado.paso === "form") && (
          <DialogTitle className="sr-only">Pasar a inventario</DialogTitle>
        )}

        {estado.paso === "revisando" && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <AroCarga className="h-4 w-4" />
            Revisando el producto...
          </div>
        )}

        {estado.paso === "error" && (
          <ErrorDeCarga
            que="las variantes del producto"
            error={estado.error}
            onReintentar={() => {
              setEstado({ paso: "revisando" })
              setIntento((n) => n + 1)
            }}
          />
        )}

        {estado.paso === "con-variantes" && (
          <>
            <DialogHeader>
              <DialogTitle>Este producto tiene variantes</DialogTitle>
              <DialogDescription>
                &quot;{item?.nombre}&quot; tiene {estado.cantidad} variante{estado.cantidad === 1 ? "" : "s"} en el
                catálogo, cada una con su stock. Para venderlas en el POS, cargalas en Inventario y después traelas
                al catálogo con &quot;Traer del inventario&quot;.
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-end">
              <Button onClick={onClose}>Entendido</Button>
            </div>
          </>
        )}

        {estado.paso === "form" && item && (
          <InventarioForm
            prefill={{
              nombre: item.nombre,
              precioVenta: precio,
              stock: item.stock == null ? 0 : Number(item.stock),
            }}
            onClose={onClose}
            onSuccess={(saved) => {
              // Sin el producto guardado no hay qué vincular: el alta corrió igual.
              if (saved) void vincular(saved)
              else onClose()
            }}
          />
        )}

        {estado.paso === "sin-vincular" && (
          <>
            <DialogHeader>
              <DialogTitle>Falta vincularlo al catálogo</DialogTitle>
              <DialogDescription>
                &quot;{estado.guardado.nombre}&quot; ya se creó en Inventario ({estado.guardado.codigo}), pero no se
                pudo vincular con el producto del catálogo: {estado.error}.
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose} disabled={vinculando}>
                Cerrar
              </Button>
              <Button onClick={() => vincular(estado.guardado)} disabled={vinculando}>
                {vinculando && <AroCarga className="h-4 w-4 mr-2" />}
                Reintentar
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

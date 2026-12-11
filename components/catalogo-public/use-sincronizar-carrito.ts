"use client"

import { useEffect, useRef } from "react"
import { toast } from "sonner"
import { cartKey } from "@/lib/catalogo-validators"
import { sincronizarCarrito, type useCart, type Vigentes } from "./use-cart"

interface ItemPublico {
  id: string
  precio: number | null
  stock_disponible: number | null
  variantes?: Array<{ id: string; precio: number | null; stock: number | null }>
}

/** Precio y stock actuales por clave de carrito, con las mismas reglas que al agregar. */
export function vigentesDelCatalogo(items: ItemPublico[]): Vigentes {
  const m: Vigentes = new Map()
  for (const it of items) {
    const precioBase = it.precio != null ? Number(it.precio) : null
    if (it.variantes && it.variantes.length > 0) {
      for (const v of it.variantes) {
        m.set(cartKey({ id: it.id, varianteId: v.id }), {
          precio: v.precio != null ? Number(v.precio) : precioBase,
          stock: v.stock ?? null,
        })
      }
    } else {
      m.set(cartKey({ id: it.id }), { precio: precioBase, stock: it.stock_disponible })
    }
  }
  return m
}

/**
 * Al cargar el catálogo, pone el carrito guardado al día con los precios y el
 * stock actuales (una vez, después de leerlo de localStorage) y avisa si algo
 * cambió.
 */
export function useSincronizarCarrito(cart: ReturnType<typeof useCart>, items: ItemPublico[]) {
  const hecho = useRef(false)
  const { hydrated, items: enCarrito, sincronizar } = cart
  useEffect(() => {
    if (!hydrated || hecho.current) return
    hecho.current = true
    if (enCarrito.length === 0) return
    const vigentes = vigentesDelCatalogo(items)
    const { cambios } = sincronizarCarrito(enCarrito, vigentes)
    if (cambios === 0) return
    sincronizar(vigentes)
    toast.info(
      cambios === 1
        ? "Actualizamos un producto de tu carrito con el precio y el stock de hoy."
        : `Actualizamos ${cambios} productos de tu carrito con el precio y el stock de hoy.`,
    )
  }, [hydrated, enCarrito, items, sincronizar])
}

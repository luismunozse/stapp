"use client"

import { useEffect, useState, useCallback } from "react"
import { cartKey, cartSchema } from "@/lib/catalogo-validators"

export interface CartItem {
  id: string
  nombre: string
  precio: number
  cantidad: number
  imagen_url?: string | null
  stock_disponible: number | null
  varianteId?: string | null
  varianteEtiqueta?: string | null
}

const STORAGE_PREFIX = "stapp:catalogo-cart:"

/** Precio y stock actuales por clave de carrito (cartKey). */
export type Vigentes = Map<string, { precio: number | null; stock: number | null }>

/**
 * Pone al día un carrito guardado con el precio y el stock actuales del
 * catálogo. Antes el carrito de localStorage conservaba el precio del día en
 * que se agregó: el cliente veía un total viejo y el taller recibía otro.
 * Saca lo que ya no se vende (no está, sin precio o sin stock) y baja la
 * cantidad si el stock no alcanza. `cambios` cuenta las líneas que el cliente
 * tiene que notar (precio, cantidad o quitadas). Sin cambios devuelve el mismo array.
 */
export function sincronizarCarrito(prev: CartItem[], vigentes: Vigentes): { items: CartItem[]; cambios: number } {
  let cambios = 0
  let tocado = false
  const items = prev.flatMap((i) => {
    const v = vigentes.get(cartKey(i))
    if (!v || v.precio == null || v.stock === 0) {
      cambios++
      tocado = true
      return []
    }
    const cantidad = Math.min(i.cantidad, v.stock ?? Infinity)
    if (v.precio !== i.precio || cantidad !== i.cantidad) cambios++
    if (v.precio !== i.precio || cantidad !== i.cantidad || v.stock !== i.stock_disponible) {
      tocado = true
      return [{ ...i, precio: v.precio, stock_disponible: v.stock, cantidad }]
    }
    return [i]
  })
  return { items: tocado ? items : prev, cambios }
}

function readCart(slug: string): CartItem[] {
  if (typeof window === "undefined") return []
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + slug)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    // Validar shape contra schema — defensa contra storage corrupto
    // (versiones viejas, manipulación manual, otros scripts).
    const result = cartSchema.safeParse(parsed)
    if (!result.success) {
      localStorage.removeItem(STORAGE_PREFIX + slug)
      return []
    }
    return result.data as CartItem[]
  } catch {
    return []
  }
}

function writeCart(slug: string, items: CartItem[]) {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(STORAGE_PREFIX + slug, JSON.stringify(items))
  } catch {
    /* ignore */
  }
}

/**
 * `maxUnidades`: tope de unidades por producto que acepta el catálogo (436).
 * El carrito nunca pasa del menor entre ese tope y el stock disponible.
 */
export function useCart(slug: string, maxUnidades?: number) {
  const tope = useCallback(
    (stock: number | null | undefined) => Math.min(stock ?? Infinity, maxUnidades ?? Infinity),
    [maxUnidades],
  )

  const [items, setItems] = useState<CartItem[]>([])
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    setItems(readCart(slug))
    setHydrated(true)
  }, [slug])

  useEffect(() => {
    if (hydrated) writeCart(slug, items)
  }, [slug, items, hydrated])

  // `cantidad` sale del argumento o, si no viene, de la que trae el ítem (el
  // detalle de producto arma un CartItem completo). Antes el 1 por defecto
  // pisaba la cantidad elegida.
  const add = useCallback((item: Omit<CartItem, "cantidad"> & { cantidad?: number }, cantidadArg?: number) => {
    const { cantidad: cantidadItem, ...base } = item
    const cantidad = cantidadArg ?? cantidadItem ?? 1
    setItems((prev) => {
      const k = cartKey(item)
      const existing = prev.find((i) => cartKey(i) === k)
      const max = tope(item.stock_disponible)
      if (existing) {
        const nueva = Math.min(max, existing.cantidad + cantidad)
        return prev.map((i) => (cartKey(i) === k ? { ...i, cantidad: nueva } : i))
      }
      return [...prev, { ...base, cantidad: Math.max(1, Math.min(max, cantidad)) }]
    })
  }, [tope])

  const remove = useCallback((key: string) => {
    setItems((prev) => prev.filter((i) => cartKey(i) !== key))
  }, [])

  const setCantidad = useCallback((key: string, cantidad: number) => {
    setItems((prev) => {
      if (cantidad <= 0) return prev.filter((i) => cartKey(i) !== key)
      return prev.map((i) => {
        if (cartKey(i) !== key) return i
        const max = tope(i.stock_disponible)
        return { ...i, cantidad: Math.min(max, cantidad) }
      })
    })
  }, [tope])

  const clear = useCallback(() => setItems([]), [])

  /** Aplica sincronizarCarrito (arriba) al carrito guardado. */
  const sincronizar = useCallback((vigentes: Vigentes) => {
    setItems((prev) => sincronizarCarrito(prev, vigentes).items)
  }, [])

  const total = items.reduce((s, i) => s + i.precio * i.cantidad, 0)
  const count = items.reduce((s, i) => s + i.cantidad, 0)

  return { items, add, remove, setCantidad, clear, sincronizar, total, count, hydrated, cartKey, maxUnidades }
}

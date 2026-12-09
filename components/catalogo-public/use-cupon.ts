"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"

export interface CuponAplicado {
  codigo: string
  descuento: number
  /** Subtotal del carrito para el que se calculó `descuento`. */
  subtotal: number
}

type Validacion =
  | { ok: true; cupon: CuponAplicado }
  | { ok: false; error: string }

async function validarCupon(slug: string, codigo: string, subtotal: number): Promise<Validacion> {
  const res = await fetch(`/api/public/catalogo/${slug}/cupon/validar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codigo, subtotal }),
  })
  if (!res.ok && res.status !== 400) return { ok: false, error: "Error al validar cupón" }
  const data = await res.json().catch(() => ({ ok: false, error: "Respuesta inválida" }))
  if (!data.ok) return { ok: false, error: data.error || "Cupón inválido" }
  return {
    ok: true,
    cupon: { codigo: data.codigo, descuento: Number(data.descuento_aplicado) || 0, subtotal },
  }
}

/**
 * Hook que encapsula validación de cupón contra el endpoint público.
 * Mantiene estado: input, aplicado, error, loading.
 *
 * Extraído de cart-drawer.tsx (era ~50 LOC inline). Permite reusarlo desde
 * cualquier otro flow que aplique cupones (kiosco, app móvil) sin duplicar
 * el fetch + manejo de errores.
 *
 * El descuento vale para el subtotal con el que se validó. Si el carrito cambia
 * con un cupón aplicado, se vuelve a validar contra el subtotal nuevo; si ya no
 * aplica (o no se puede confirmar) se quita. Antes quedaba congelado: 20% de un
 * carrito de $10.000 seguía descontando $2.000 después de vaciarlo a $1.000.
 */
export function useCupon(slug: string, getSubtotal: () => number) {
  const [input, setInput] = useState("")
  const [aplicado, setAplicado] = useState<CuponAplicado | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [validating, setValidating] = useState(false)
  // Solo cuenta la respuesta de la última validación pedida.
  const pedidoRef = useRef(0)

  const aplicar = useCallback(async () => {
    const codigo = input.trim().toUpperCase()
    if (!codigo) return
    const pedido = ++pedidoRef.current
    setValidating(true)
    setError(null)
    try {
      const r = await validarCupon(slug, codigo, getSubtotal())
      if (pedido !== pedidoRef.current) return
      if (!r.ok) {
        setError(r.error)
        setAplicado(null)
        return
      }
      setAplicado(r.cupon)
      toast.success(`Cupón ${r.cupon.codigo} aplicado`)
    } catch {
      if (pedido === pedidoRef.current) setError("Error al validar cupón")
    } finally {
      if (pedido === pedidoRef.current) setValidating(false)
    }
  }, [slug, input, getSubtotal])

  const quitar = useCallback(() => {
    pedidoRef.current++
    setAplicado(null)
    setInput("")
    setError(null)
    setValidating(false)
  }, [])

  // Revalidar cuando cambia el subtotal con un cupón aplicado.
  const subtotal = getSubtotal()
  const codigoAplicado = aplicado?.codigo ?? null
  const subtotalValidado = aplicado?.subtotal ?? null
  useEffect(() => {
    if (codigoAplicado === null || subtotalValidado === subtotal) return
    const pedido = ++pedidoRef.current
    setValidating(true)
    validarCupon(slug, codigoAplicado, subtotal)
      .catch((): Validacion => ({ ok: false, error: "No se pudo volver a validar el cupón. Aplicalo de nuevo." }))
      .then((r) => {
        if (pedido !== pedidoRef.current) return
        if (r.ok) {
          setAplicado(r.cupon)
        } else {
          setAplicado(null)
          setError(r.error)
        }
        setValidating(false)
      })
  }, [slug, codigoAplicado, subtotalValidado, subtotal])

  return { input, setInput, aplicado, error, validating, aplicar, quitar }
}

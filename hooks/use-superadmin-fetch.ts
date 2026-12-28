"use client"

import { useState, useCallback, useRef, useEffect } from "react"
import { toast } from "sonner"
import { ErrorDeApi, MENSAJE_SIN_CONEXION } from "@/lib/pedir-api"

interface UseSuperadminFetchOptions {
  /** Show toast on error (default: true) */
  showErrorToast?: boolean
  /** Show toast on success for mutations (default: true) */
  showSuccessToast?: boolean
}

interface FetchState<T> {
  data: T | null
  loading: boolean
  error: ErrorDeApi | null
}

/**
 * Hook for standardized superadmin API calls with:
 * - Automatic AbortController for cleanup
 * - Toast notifications for errors and successes
 * - Loading state management
 * - Type-safe responses
 *
 * Si falla un refresco, `data` conserva lo último que se leyó de esa misma dirección y
 * `error` queda cargado: la pantalla tiene que mostrarlo (`carga` de PageShell o
 * ErrorDeCarga), porque sin datos una falla se ve igual que "no hay nada".
 */
export function useSuperadminFetch<T>(
  options: UseSuperadminFetchOptions = {}
) {
  const { showErrorToast = true, showSuccessToast = true } = options
  const [state, setState] = useState<FetchState<T>>({
    data: null,
    loading: false,
    error: null,
  })
  const abortControllerRef = useRef<AbortController | null>(null)
  /** Dirección (sin filtros) de la que salió `data`. */
  const rutaDeDatosRef = useRef<string | null>(null)

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
    }
  }, [])

  const fetchData = useCallback(
    async (
      url: string,
      fetchOptions?: RequestInit & { successMessage?: string }
    ): Promise<T | null> => {
      // Abort previous request
      abortControllerRef.current?.abort()
      const controller = new AbortController()
      abortControllerRef.current = controller

      // Otra dirección es otra ficha: los datos de la anterior no sirven.
      const ruta = url.split("?")[0]
      const mismaRuta = rutaDeDatosRef.current === ruta
      setState((prev) => ({
        data: mismaRuta ? prev.data : null,
        loading: true,
        error: null,
      }))
      const fallar = (error: ErrorDeApi) => {
        setState((prev) => ({ ...prev, loading: false, error }))
        if (showErrorToast) toast.error(error.message)
        return null
      }

      try {
        const { successMessage, ...restOptions } = fetchOptions || {}
        const res = await fetch(url, {
          ...restOptions,
          signal: controller.signal,
        })

        if (!res.ok) {
          const cuerpo = await res.json().catch(() => null)
          return fallar(new ErrorDeApi(cuerpo?.error || `Error (${res.status})`, res.status))
        }

        const data = await res.json()
        rutaDeDatosRef.current = ruta
        setState({ data, loading: false, error: null })

        if (successMessage && showSuccessToast) {
          toast.success(successMessage)
        }

        return data
      } catch (error: unknown) {
        if (error instanceof Error && error.name === "AbortError") {
          return null
        }
        return fallar(new ErrorDeApi(MENSAJE_SIN_CONEXION, 0))
      }
    },
    [showErrorToast, showSuccessToast]
  )

  const reset = useCallback(() => {
    abortControllerRef.current?.abort()
    rutaDeDatosRef.current = null
    setState({ data: null, loading: false, error: null })
  }, [])

  return {
    ...state,
    fetchData,
    reset,
  }
}

/**
 * Hook for superadmin mutations (POST, PUT, PATCH, DELETE) with:
 * - Loading state per mutation
 * - Toast feedback
 * - Optional callback on success
 */
export function useSuperadminMutation<TResponse = unknown>() {
  const [loading, setLoading] = useState(false)

  const mutate = useCallback(
    async (
      url: string,
      options: {
        method: "POST" | "PUT" | "PATCH" | "DELETE"
        body?: unknown
        successMessage?: string
        errorMessage?: string
        onSuccess?: (data: TResponse) => void
      }
    ): Promise<TResponse | null> => {
      setLoading(true)
      try {
        const res = await fetch(url, {
          method: options.method,
          headers: { "Content-Type": "application/json" },
          ...(options.body !== undefined && {
            body: JSON.stringify(options.body),
          }),
        })

        const data = await res.json()

        if (!res.ok) {
          toast.error(
            data.error || options.errorMessage || `Error (${res.status})`
          )
          return null
        }

        if (options.successMessage) {
          toast.success(data.message || options.successMessage)
        }

        options.onSuccess?.(data)
        return data
      } catch (error: unknown) {
        const msg =
          error instanceof Error ? error.message : "Error de conexión"
        toast.error(options.errorMessage || msg)
        return null
      } finally {
        setLoading(false)
      }
    },
    []
  )

  return { mutate, loading }
}

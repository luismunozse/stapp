"use client"

import { useCallback, useEffect, useState } from "react"
import { ErrorDeApi, leerApi } from "@/lib/pedir-api"

/** Se cayó la red o el servidor. Un 403 o un 404 no son una falla: ese usuario no ve ese dato. */
export function esFalla(err: unknown): boolean {
  return !(err instanceof ErrorDeApi) || err.status === 0 || err.status >= 500
}

/**
 * Saldo a favor del cliente. `fallo` separa "no tiene" de "no se pudo leer": antes las dos
 * eran 0 y la opción de cobrar con el saldo desaparecía sin explicación.
 */
export function useSaldoCuenta(clienteId: string | null | undefined) {
  const [lectura, setLectura] = useState<{ clienteId: string; saldo: number; fallo: boolean } | null>(null)
  const [intento, setIntento] = useState(0)

  useEffect(() => {
    if (!clienteId) return
    let cancelado = false
    leerApi(`/api/clientes/${clienteId}/cuenta-corriente`)
      .then((data) => {
        if (!cancelado) setLectura({ clienteId, saldo: data?.saldo || 0, fallo: false })
      })
      .catch((err) => {
        if (!cancelado) setLectura({ clienteId, saldo: 0, fallo: esFalla(err) })
      })
    return () => {
      cancelado = true
    }
  }, [clienteId, intento])

  const vigente = lectura !== null && lectura.clienteId === clienteId ? lectura : null
  return {
    saldoCuenta: vigente?.saldo ?? 0,
    saldoFallo: vigente?.fallo ?? false,
    reintentarSaldo: useCallback(() => setIntento((n) => n + 1), []),
  }
}

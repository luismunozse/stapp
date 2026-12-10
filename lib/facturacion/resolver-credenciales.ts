/**
 * Traduce una fila de `facturacion_credenciales` a las credenciales tipadas
 * del proveedor que corresponda, descifrando los secretos recién acá.
 *
 * Existe como módulo aparte de la ruta de emisión porque es el único lugar
 * donde una fila mal formada puede convertirse en un `TypeError` opaco:
 * `decryptSecret(null)` explota sin decir cuál columna falta. Acá se
 * chequean primero y se falla con un error con nombre.
 */

import { decryptSecret } from "@/lib/facturacion/crypto"
import { getCertificadoStapp } from "@/lib/facturacion/arca/stapp-cert"
import { condicionFiscalDeFila } from "@/lib/facturacion/derive"
import type { ArcaCredenciales, CondicionFiscalEmisor } from "@/lib/facturacion/types"

export class CredencialesIncompletasError extends Error {
  constructor(provider: string, faltantes: string[]) {
    super(`Credenciales de ${provider} incompletas: falta ${faltantes.join(", ")}`)
    this.name = "CredencialesIncompletasError"
  }
}

/**
 * La delegación existe del lado de ARCA para el CUIT de la plataforma, no para
 * una org: cualquier org podría declarar el CUIT de otra. Hasta que la
 * plataforma verifica que el CUIT pertenece a la org (estado 'conectado'), no
 * se arma ninguna credencial delegada. Extiende CredencialesIncompletasError
 * para que las rutas existentes lo traduzcan a un 400 con este mensaje.
 */
export class DelegacionNoVerificadaError extends CredencialesIncompletasError {
  constructor() {
    super("ARCA delegado", ["verificación"])
    this.name = "DelegacionNoVerificadaError"
    this.message =
      "La delegación de ARCA está pendiente de verificación por STApp. Te avisamos cuando quede habilitada."
  }
}

/**
 * La fila es de un proveedor que STApp ya no ofrece (el externo anterior a
 * ARCA, o una fila previa a la migración 299, sin `provider`). No se descifra
 * nada: la org tiene que conectar ARCA. Extiende CredencialesIncompletasError
 * para que las rutas existentes lo traduzcan a un 400 con este mensaje.
 */
export class ProveedorRetiradoError extends CredencialesIncompletasError {
  constructor() {
    super("facturación", ["ARCA"])
    this.name = "ProveedorRetiradoError"
    this.message =
      "El proveedor de facturación que tenías conectado ya no está disponible. Conectá ARCA desde Configuración para volver a facturar."
  }
}

export type CredencialesResueltas =
  | { provider: "arca"; creds: ArcaCredenciales }
  | { provider: "arca_delegado"; creds: ArcaCredenciales }

interface CredencialesRow {
  provider?: string | null
  estado?: string | null
  cuit?: string | null
  cert_pem_enc?: string | null
  key_pem_enc?: string | null
  punto_venta?: number | null
  condicion_fiscal?: string | null
}

export interface ResolverCredencialesParams {
  row: CredencialesRow
  organizationId: string
  /** Ambiente ARCA resuelto por `isArcaProduction()`. */
  production: boolean
}

function exigir(row: CredencialesRow, columnas: Array<keyof CredencialesRow>, provider: string): void {
  const faltantes = columnas.filter((c) => row[c] == null).map(String)
  if (faltantes.length > 0) {
    throw new CredencialesIncompletasError(provider, faltantes)
  }
}

export function resolverCredenciales(params: ResolverCredencialesParams): CredencialesResueltas {
  const { row, organizationId, production } = params
  const condicionFiscal: CondicionFiscalEmisor = condicionFiscalDeFila(row.condicion_fiscal)
  const puntoVenta = row.punto_venta ?? 1

  // Delegación: el certificado es el de la PLATAFORMA y la fila del taller
  // solo aporta su CUIT. La identidad queda partida en dos a propósito —
  // AFIP deriva la del WSAA del subject del certificado, no del Auth.Cuit.
  if (row.provider === "arca_delegado") {
    exigir(row, ["cuit"], "ARCA delegado")
    if (row.estado !== "conectado") throw new DelegacionNoVerificadaError()
    const plataforma = getCertificadoStapp()

    return {
      provider: "arca_delegado",
      creds: {
        organizationId,
        cuit: plataforma.cuit,
        cuitRepresentado: row.cuit as string,
        certPem: plataforma.certPem,
        keyPem: plataforma.keyPem,
        puntoVenta,
        condicionFiscal,
        production,
      },
    }
  }

  if (row.provider === "arca") {
    exigir(row, ["cuit", "cert_pem_enc", "key_pem_enc"], "ARCA")

    return {
      provider: "arca",
      creds: {
        organizationId,
        cuit: row.cuit as string,
        certPem: decryptSecret(row.cert_pem_enc as string),
        keyPem: decryptSecret(row.key_pem_enc as string),
        puntoVenta,
        condicionFiscal,
        production,
      },
    }
  }

  // Cualquier otra fila (proveedor externo retirado, o anterior a la migración
  // 299 y sin `provider`) no sirve para emitir.
  throw new ProveedorRetiradoError()
}

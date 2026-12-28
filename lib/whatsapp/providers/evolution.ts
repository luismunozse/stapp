/**
 * Cliente Evolution API (Baileys self-hosted).
 * Docs: https://doc.evolution-api.com
 *
 * Endpoints usados:
 *   POST /instance/create
 *   GET  /instance/connect/:instanceName       -> devuelve QR base64
 *   GET  /instance/connectionState/:instanceName
 *   DELETE /instance/logout/:instanceName
 *   DELETE /instance/delete/:instanceName
 *   POST /message/sendText/:instanceName       -> { number, text }
 */

import { formatPhoneForCountry } from "@/lib/countries"
import { fetchConTope } from "@/lib/whatsapp/fetch-con-tope"

export interface EvolutionCredentials {
  baseUrl: string
  apiKey: string
  instanceName: string
}

export interface EvolutionSendResult {
  success: boolean
  messageId?: string
  error?: string
  /** El número existe pero no tiene cuenta de WhatsApp: no dice nada de la sesión. */
  numeroSinWhatsapp?: boolean
}

export interface EvolutionConnectionState {
  state: "open" | "connecting" | "close" | "qr" | "unknown"
  qrBase64?: string
  pairingCode?: string
  error?: string
}

function buildUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`
}

async function evoFetch<T = unknown>(
  creds: EvolutionCredentials,
  path: string,
  init: RequestInit = {}
): Promise<{ ok: boolean; status: number; data: T | null; raw: string }> {
  const url = buildUrl(creds.baseUrl, path)
  const res = await fetchConTope(url, {
    ...init,
    headers: {
      apikey: creds.apiKey,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  })

  const raw = await res.text()
  let data: T | null = null
  try {
    data = raw ? (JSON.parse(raw) as T) : null
  } catch {
    data = null
  }

  return { ok: res.ok, status: res.status, data, raw }
}

/**
 * Formatear telefono al formato Evolution: digitos puros con codigo pais.
 * Usa el pais de la organizacion (countryCode) para resolver numeros locales;
 * Argentina como fallback cuando no se conoce el pais. Acepta entrada con o sin
 * +, espacios, guiones, 15.
 */
export function formatPhoneNumber(phone: string, countryCode?: string | null): string {
  let cleaned: string
  if (countryCode) {
    cleaned = formatPhoneForCountry(phone, countryCode)
  } else {
    cleaned = phone.replace(/\D/g, "")
    if (cleaned.startsWith("0")) cleaned = cleaned.substring(1)
    if (!cleaned.startsWith("54")) cleaned = "54" + cleaned
  }
  // Limpieza del viejo prefijo "15" de moviles argentinos (no afecta otros paises).
  cleaned = cleaned.replace(/^(54\d{2,4})15(\d{6,8})$/, "$1$2")
  return cleaned
}

/**
 * Crear instancia en Evolution. Idempotente desde el lado del caller:
 * si ya existe, devolvera 403/409 y debe tratarse como ok.
 */
export async function createInstance(creds: EvolutionCredentials): Promise<{
  success: boolean
  alreadyExists?: boolean
  error?: string
}> {
  try {
    const { ok, status, data, raw } = await evoFetch<{ instance?: unknown }>(
      creds,
      "/instance/create",
      {
        method: "POST",
        body: JSON.stringify({
          instanceName: creds.instanceName,
          qrcode: true,
          integration: "WHATSAPP-BAILEYS",
        }),
      }
    )

    if (ok) return { success: true }

    // 403/409 suele indicar instancia existente
    if (status === 403 || status === 409) {
      return { success: true, alreadyExists: true }
    }

    return {
      success: false,
      error: extractError(data) || `HTTP ${status}: ${raw.slice(0, 200)}`,
    }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Error de conexión" }
  }
}

/**
 * Pide QR / pairing code. Si el numero ya esta vinculado devuelve state=open.
 */
export async function connectInstance(
  creds: EvolutionCredentials
): Promise<EvolutionConnectionState> {
  try {
    const { ok, status, data, raw } = await evoFetch<{
      base64?: string
      code?: string
      pairingCode?: string
      qrcode?: { base64?: string; pairingCode?: string }
      instance?: { state?: string }
    }>(creds, `/instance/connect/${encodeURIComponent(creds.instanceName)}`, {
      method: "GET",
    })

    if (!ok) {
      return {
        state: "unknown",
        error: extractError(data) || `HTTP ${status}: ${raw.slice(0, 200)}`,
      }
    }

    const qrBase64 =
      data?.qrcode?.base64 || data?.base64 || (data?.code?.startsWith("data:image") ? data.code : undefined)
    const pairingCode = data?.qrcode?.pairingCode || data?.pairingCode

    if (data?.instance?.state === "open") {
      return { state: "open" }
    }

    return {
      state: qrBase64 ? "qr" : "connecting",
      qrBase64,
      pairingCode,
    }
  } catch (err) {
    return { state: "unknown", error: err instanceof Error ? err.message : "Error de conexión" }
  }
}

export interface EvolutionInstanceInfo {
  name: string
  state: EvolutionConnectionState["state"]
  /** 401 = el teléfono cerró la sesión: no se recupera sin reescanear el QR. */
  disconnectionReasonCode: number | null
  /** Última modificación de la fila en Evolution. */
  updatedAt: string | null
}

/**
 * Lista todas las instancias del servidor en UNA llamada, con su estado.
 *
 * Sirve de doble propósito para el health check: es el probe de plataforma
 * (si esto falla, el servidor está caído o la api key ya no vale) y a la vez la
 * fuente de estados, evitando N llamadas a /instance/connectionState.
 *
 * Shape verificado contra Evolution v2.1.1: array plano de objetos con
 * `name`, `connectionStatus`, `disconnectionReasonCode`, `updatedAt`.
 */
export async function fetchInstances(
  creds: Pick<EvolutionCredentials, "baseUrl" | "apiKey">
): Promise<{ ok: boolean; instances: EvolutionInstanceInfo[]; error?: string }> {
  try {
    const res = await fetchConTope(buildUrl(creds.baseUrl, "/instance/fetchInstances"), {
      method: "GET",
      headers: { apikey: creds.apiKey, "Content-Type": "application/json" },
    })

    if (!res.ok) return { ok: false, instances: [], error: `HTTP ${res.status}` }

    const raw = await res.text()
    let parsed: unknown
    try {
      parsed = raw ? JSON.parse(raw) : null
    } catch {
      return { ok: false, instances: [], error: "Respuesta no es JSON" }
    }

    // Toleramos tanto el array plano como un objeto { instances: [...] }.
    const lista = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { instances?: unknown[] } | null)?.instances)
        ? (parsed as { instances: unknown[] }).instances
        : null

    if (!lista) return { ok: false, instances: [], error: "Shape inesperado en fetchInstances" }

    const instances: EvolutionInstanceInfo[] = []
    for (const item of lista) {
      if (!item || typeof item !== "object") continue
      const i = item as Record<string, unknown>
      const nested = (i.instance && typeof i.instance === "object" ? i.instance : i) as Record<string, unknown>
      const name = typeof nested.name === "string" ? nested.name
        : typeof nested.instanceName === "string" ? nested.instanceName
        : null
      if (!name) continue

      const rawState = String(nested.connectionStatus ?? nested.status ?? nested.state ?? "unknown").toLowerCase()
      const state: EvolutionConnectionState["state"] =
        rawState === "open" ? "open"
        : rawState === "connecting" ? "connecting"
        : rawState === "close" || rawState === "closed" ? "close"
        : "unknown"

      const code = Number(nested.disconnectionReasonCode)
      instances.push({
        name,
        state,
        disconnectionReasonCode: Number.isFinite(code) ? code : null,
        updatedAt: typeof nested.updatedAt === "string" ? nested.updatedAt : null,
      })
    }

    return { ok: true, instances }
  } catch (err) {
    return { ok: false, instances: [], error: err instanceof Error ? err.message : "Error de conexión" }
  }
}

export async function getConnectionState(
  creds: EvolutionCredentials
): Promise<EvolutionConnectionState> {
  try {
    const { ok, status, data, raw } = await evoFetch<{
      instance?: { state?: string }
      state?: string
    }>(creds, `/instance/connectionState/${encodeURIComponent(creds.instanceName)}`, {
      method: "GET",
    })

    if (!ok) {
      return {
        state: "unknown",
        error: extractError(data) || `HTTP ${status}: ${raw.slice(0, 200)}`,
      }
    }

    const raw_state = (data?.instance?.state || data?.state || "unknown").toLowerCase()
    const state =
      raw_state === "open"
        ? "open"
        : raw_state === "connecting"
        ? "connecting"
        : raw_state === "close" || raw_state === "closed"
        ? "close"
        : "unknown"

    return { state }
  } catch (err) {
    return { state: "unknown", error: err instanceof Error ? err.message : "Error de conexión" }
  }
}

export async function logoutInstance(creds: EvolutionCredentials): Promise<{ success: boolean; error?: string }> {
  try {
    const { ok, status, data, raw } = await evoFetch(
      creds,
      `/instance/logout/${encodeURIComponent(creds.instanceName)}`,
      { method: "DELETE" }
    )
    if (ok) return { success: true }
    return { success: false, error: extractError(data) || `HTTP ${status}: ${raw.slice(0, 200)}` }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Error de conexión" }
  }
}

export async function deleteInstance(creds: EvolutionCredentials): Promise<{ success: boolean; error?: string }> {
  try {
    const { ok, status, data, raw } = await evoFetch(
      creds,
      `/instance/delete/${encodeURIComponent(creds.instanceName)}`,
      { method: "DELETE" }
    )
    if (ok || status === 404) return { success: true }
    return { success: false, error: extractError(data) || `HTTP ${status}: ${raw.slice(0, 200)}` }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Error de conexión" }
  }
}

export async function sendText(
  creds: EvolutionCredentials,
  to: string,
  text: string,
  countryCode?: string | null
): Promise<EvolutionSendResult> {
  try {
    const number = formatPhoneNumber(to, countryCode)
    const { ok, status, data, raw } = await evoFetch<{
      key?: { id?: string }
      messageId?: string
    }>(creds, `/message/sendText/${encodeURIComponent(creds.instanceName)}`, {
      method: "POST",
      body: JSON.stringify({
        number,
        text,
      }),
    })

    if (!ok) {
      if (esNumeroSinWhatsapp(data)) {
        return { success: false, error: ERROR_SIN_WHATSAPP, numeroSinWhatsapp: true }
      }
      return {
        success: false,
        error: extractError(data) || `HTTP ${status}: ${raw.slice(0, 200)}`,
      }
    }

    return {
      success: true,
      messageId: data?.key?.id || data?.messageId,
    }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Error de conexión" }
  }
}

const ERROR_SIN_WHATSAPP =
  "Ese número no tiene WhatsApp (puede ser un teléfono fijo). Revisalo en la ficha del cliente."

/** Lo que Evolution manda en `response.message`, siempre como lista. */
function mensajesDeRespuesta(data: unknown): unknown[] {
  if (!data || typeof data !== "object") return []
  const response = (data as { response?: unknown }).response
  if (!response || typeof response !== "object") return []
  const message = (response as { message?: unknown }).message
  return Array.isArray(message) ? message : message === undefined ? [] : [message]
}

/**
 * Evolution chequea que el número tenga WhatsApp antes de enviar. Si no tiene,
 * contesta 400 "Bad Request" con `response.message: [{ exists: false, number }]`.
 */
function esNumeroSinWhatsapp(data: unknown): boolean {
  return mensajesDeRespuesta(data).some(
    (m) => !!m && typeof m === "object" && (m as { exists?: unknown }).exists === false
  )
}

function extractError(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined
  const d = data as Record<string, unknown>
  // El detalle va primero: `error` solo repite el nombre del código HTTP.
  const detalle = mensajesDeRespuesta(data).filter((m): m is string => typeof m === "string")
  if (detalle.length > 0) return detalle.join("; ")
  if (typeof d.message === "string") return d.message
  if (typeof d.error === "string") return d.error
  if (Array.isArray(d.message)) return d.message.join("; ")
  return undefined
}

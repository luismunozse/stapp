import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock } from "../api/helpers"
import { supabaseAdmin } from "@/lib/supabase"
import { revokeSubscriptionPayment } from "@/lib/subscription-reversals"

/**
 * Auditoría 2026-12-09, hallazgos 2.11 y 3.20.
 *
 * 2.11: un reembolso dejaba la suscripción PAST_DUE con current_period_end en el
 * futuro; adherir al débito automático la reactivaba y el primer cobro recién
 * salía en esa fecha. El período devuelto quedaba gratis.
 *
 * 3.20: cualquier reembolso bloqueaba toda la suscripción, aunque otros pagos
 * cubrieran el período.
 */
const AHORA = new Date("2027-01-10T12:00:00.000Z")
const dias = (n: number) => new Date(AHORA.getTime() + n * 86400000).toISOString()

const pago = (over: Record<string, unknown> = {}) => ({
  id: "sp-1",
  organization_id: "org-1",
  status: "SUCCEEDED",
  period_start: dias(-9),
  period_end: dias(21),
  ...over,
})

const sub = (over: Record<string, unknown> = {}) => ({
  id: "sub-1",
  status: "ACTIVE",
  payment_provider: "MERCADOPAGO",
  current_period_end: dias(21),
  ...over,
})

/**
 * Cada llamada a from(tabla) devuelve la siguiente cadena de su cola: la
 * reversión hace varias consultas distintas sobre la misma tabla.
 */
function colas(porTabla: Record<string, ReturnType<typeof createChainMock>[]>) {
  const usadas: Record<string, ReturnType<typeof createChainMock>[]> = {}
  vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
    const cola = porTabla[tabla] ?? []
    const chain = cola.shift() ?? createChainMock(null, { message: `sin mock: ${tabla}` })
    ;(usadas[tabla] ??= []).push(chain)
    return chain
  }) as never)
  return usadas
}

const updatesDe = (chains: ReturnType<typeof createChainMock>[] = []) =>
  chains.flatMap((c) => c.update.mock.calls.map((x: unknown[]) => x[0] as Record<string, unknown>))

describe("revokeSubscriptionPayment", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(AHORA)
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("el único pago del período: PAST_DUE y la fecha de fin deja de estar en el futuro (2.11)", async () => {
    const usadas = colas({
      subscription_payments: [
        createChainMock([{ id: "sp-1" }]), // toma el pago
        createChainMock([]), // otros pagos que cubran hoy: ninguno
      ],
      subscriptions: [createChainMock(sub()), createChainMock(null)],
    })

    const r = await revokeSubscriptionPayment(pago(), "REFUND", "MERCADOPAGO")

    expect(r).toMatchObject({ status: "PROCESSED", reason: "payment_refunded_access_revoked" })
    const [update] = updatesDe(usadas.subscriptions)
    expect(update.status).toBe("PAST_DUE")
    expect(update.current_period_end).toBe(AHORA.toISOString())
  })

  it("con otro pago apilado adelante: acorta el período y sigue ACTIVE (3.20)", async () => {
    // Pagó enero y adelantó febrero: fin en +51 días. Se devuelve enero (30 días).
    const usadas = colas({
      subscription_payments: [createChainMock([{ id: "sp-1" }])],
      subscriptions: [createChainMock(sub({ current_period_end: dias(51) })), createChainMock(null)],
    })

    const r = await revokeSubscriptionPayment(pago(), "REFUND", "MERCADOPAGO")

    expect(r).toMatchObject({ status: "PROCESSED", reason: "payment_refunded_period_shortened" })
    const [update] = updatesDe(usadas.subscriptions)
    expect(update).not.toHaveProperty("status")
    expect(update.current_period_end).toBe(dias(21))
  })

  it("contracargo de un cobro viejo con el período actual pago por otro: no se corta (3.20)", async () => {
    const usadas = colas({
      subscription_payments: [
        createChainMock([{ id: "sp-1" }]),
        createChainMock([{ id: "sp-actual" }]), // el pago de este mes cubre hoy
      ],
      subscriptions: [createChainMock(sub())],
    })

    const r = await revokeSubscriptionPayment(
      pago({ period_start: dias(-190), period_end: dias(-160) }),
      "CHARGEBACK",
      "MERCADOPAGO"
    )

    expect(r).toMatchObject({
      status: "PROCESSED",
      reason: "payment_charged_back_covered_by_other_payment",
    })
    expect(updatesDe(usadas.subscriptions)).toEqual([])
    // El pago sí queda REFUNDED.
    expect(updatesDe(usadas.subscription_payments)).toEqual([{ status: "REFUNDED" }])
  })

  it("la organización ya paga por otro proveedor: no se toca su suscripción", async () => {
    const usadas = colas({
      subscription_payments: [createChainMock([{ id: "sp-1" }])],
      subscriptions: [createChainMock(sub({ payment_provider: "CREEM", current_period_end: dias(28) }))],
    })

    const r = await revokeSubscriptionPayment(pago(), "REFUND", "MERCADOPAGO")

    expect(r.status).toBe("PROCESSED")
    expect(updatesDe(usadas.subscriptions)).toEqual([])
  })

  it("entrega duplicada: la que no toma el pago no descuenta el período otra vez", async () => {
    const usadas = colas({
      subscription_payments: [createChainMock([])],
      subscriptions: [],
    })

    const r = await revokeSubscriptionPayment(pago(), "REFUND", "MERCADOPAGO")

    expect(r).toMatchObject({ status: "SKIPPED", reason: "already_processed" })
    expect(usadas.subscriptions).toBeUndefined()
  })

  it("si no se puede ajustar la suscripción, suelta el pago y relanza para que el proveedor reintente", async () => {
    const usadas = colas({
      subscription_payments: [
        createChainMock([{ id: "sp-1" }]),
        createChainMock([]),
        createChainMock(null), // deshace la marca
      ],
      subscriptions: [createChainMock(sub()), createChainMock(null, { message: "db caída" })],
    })

    await expect(revokeSubscriptionPayment(pago(), "REFUND", "MERCADOPAGO")).rejects.toMatchObject({
      message: "db caída",
    })
    expect(updatesDe(usadas.subscription_payments)).toEqual([
      { status: "REFUNDED" },
      { status: "SUCCEEDED" },
    ])
  })
})

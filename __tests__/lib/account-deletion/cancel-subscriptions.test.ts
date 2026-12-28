// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom } from "../../api/helpers"
import { montarSupabaseEnMemoria } from "../../helpers/supabase-memoria"

vi.mock("@/lib/mercadopago", () => ({ cancelPreApproval: vi.fn(), getPreApproval: vi.fn() }))
vi.mock("@/lib/creem", () => ({ cancelCreemSubscription: vi.fn() }))

import { cancelPreApproval, getPreApproval } from "@/lib/mercadopago"
import { cancelCreemSubscription } from "@/lib/creem"
import { cancelOrganizationSubscriptions, isAlreadyCanceledError } from "@/lib/account-deletion/cancel-subscriptions"

const sub = (over: Record<string, unknown> = {}) => ({
  id: "s1", canceled_at: null,
  mercadopago_preapproval_id: null, creem_subscription_id: null,
  ...over,
})

describe("cancelOrganizationSubscriptions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("sin fila de suscripción no hay nada que cancelar", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(null, null) })
    expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: true, canceled: [], skipped: true })
  })

  it("con canceled_at seteado igual llama a los proveedores con id (el débito puede seguir vivo)", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(sub({ canceled_at: "2026-10-01", mercadopago_preapproval_id: "pre1", creem_subscription_id: "cr1" })) })
    const r = await cancelOrganizationSubscriptions("o1")
    expect(r).toEqual({ ok: true, canceled: ["MERCADOPAGO", "CREEM"], skipped: false })
    expect(cancelPreApproval).toHaveBeenCalledWith("pre1")
    expect(cancelCreemSubscription).toHaveBeenCalledWith("cr1")
  })

  it("con canceled_at y sin ids de proveedor no hay nada que cancelar", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(sub({ canceled_at: "2026-10-01" })) })
    expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: true, canceled: [], skipped: false })
    expect(cancelPreApproval).not.toHaveBeenCalled()
  })

  it("cancela en cada proveedor con id", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1", creem_subscription_id: "cr1" })) })
    const r = await cancelOrganizationSubscriptions("o1")
    expect(r).toEqual({ ok: true, canceled: ["MERCADOPAGO", "CREEM"], skipped: false })
    expect(cancelPreApproval).toHaveBeenCalledWith("pre1")
    expect(cancelCreemSubscription).toHaveBeenCalledWith("cr1")
  })

  it("si uno falla intenta igual los demás y devuelve cuáles fallaron", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1", creem_subscription_id: "cr1" })) })
    vi.mocked(cancelCreemSubscription).mockRejectedValueOnce(new Error("boom"))
    const r = await cancelOrganizationSubscriptions("o1")
    expect(r).toEqual({ ok: false, failed: ["CREEM"], canceled: ["MERCADOPAGO"] })
  })

  it("'ya cancelada' cuenta como éxito (reintento tras un fallo parcial)", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1" })) })
    vi.mocked(cancelPreApproval).mockRejectedValueOnce(new Error("Cannot modify a cancelled preapproval"))
    const r = await cancelOrganizationSubscriptions("o1")
    expect(r).toEqual({ ok: true, canceled: ["MERCADOPAGO"], skipped: false })
  })

  it("rechazo con objeto plano (SDK de MercadoPago) 'ya cancelada' cuenta como éxito", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1" })) })
    vi.mocked(cancelPreApproval).mockRejectedValueOnce({ message: "Cannot modify a cancelled preapproval", status: 400 })
    expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: true, canceled: ["MERCADOPAGO"], skipped: false })
  })

  it("rechazo con objeto plano que no es 'ya cancelada' es un fallo", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1" })) })
    vi.mocked(cancelPreApproval).mockRejectedValueOnce({ message: "internal error", status: 500 })
    expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: false, failed: ["MERCADOPAGO"], canceled: [] })
  })

  describe("error no reconocido: se consulta el estado real en el proveedor", () => {
    it("MercadoPago: estado cancelled => exito", async () => {
      mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1" })) })
      vi.mocked(cancelPreApproval).mockRejectedValueOnce({ message: "algo raro", status: 400 })
      vi.mocked(getPreApproval).mockResolvedValueOnce({ status: "cancelled" } as never)
      expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: true, canceled: ["MERCADOPAGO"], skipped: false })
      expect(getPreApproval).toHaveBeenCalledWith("pre1")
    })

    it("MercadoPago: estado authorized => fallo", async () => {
      mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1" })) })
      vi.mocked(cancelPreApproval).mockRejectedValueOnce({ message: "algo raro", status: 400 })
      vi.mocked(getPreApproval).mockResolvedValueOnce({ status: "authorized" } as never)
      expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: false, failed: ["MERCADOPAGO"], canceled: [] })
    })

    it("MercadoPago: si la consulta de estado falla se conserva el fallo original", async () => {
      mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1" })) })
      vi.mocked(cancelPreApproval).mockRejectedValueOnce({ message: "algo raro", status: 400 })
      vi.mocked(getPreApproval).mockRejectedValueOnce(new Error("timeout"))
      expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: false, failed: ["MERCADOPAGO"], canceled: [] })
    })

    it("un error reconocido como 'ya cancelada' no consulta al proveedor", async () => {
      mockSupabaseFrom({ subscriptions: createChainMock(sub({ mercadopago_preapproval_id: "pre1" })) })
      vi.mocked(cancelPreApproval).mockRejectedValueOnce(new Error("Cannot modify a cancelled preapproval"))
      await cancelOrganizationSubscriptions("o1")
      expect(getPreApproval).not.toHaveBeenCalled()
    })
  })

  // 2026-12-28: la consulta pedía `rebill_subscription_id`, que no existe en
  // producción, y fallaba siempre. `montarSupabaseEnMemoria` rechaza una columna
  // que la fila no tiene; `createChainMock` no, y por eso no se vio.
  it("solo pide columnas que existen en producción", async () => {
    montarSupabaseEnMemoria({
      subscriptions: [{ id: "s1", organization_id: "o1", mercadopago_preapproval_id: null, creem_subscription_id: null }],
    })
    expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: true, canceled: [], skipped: false })
  })

  it("un error de lectura de la BD es un fallo, no 'no hay suscripción'", async () => {
    mockSupabaseFrom({ subscriptions: createChainMock(null, { message: "down" }) })
    expect(await cancelOrganizationSubscriptions("o1")).toEqual({ ok: false, failed: ["DB"], canceled: [] })
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("no se pudo leer"), { message: "down" })
  })
})

describe("isAlreadyCanceledError", () => {
  it.each([
    ["Cannot modify a cancelled preapproval", true],
    ["subscription already canceled", true],
    ["la suscripción ya está cancelada", true],
    ["timeout de red", false],
    ["401 unauthorized", false],
  ])("%s -> %s", (msg, esperado) => {
    expect(isAlreadyCanceledError(new Error(msg))).toBe(esperado)
  })
})

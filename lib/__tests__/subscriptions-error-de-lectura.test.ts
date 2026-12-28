import { beforeEach, describe, expect, it, vi } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { checkPlanLimit, getSubscriptionInfo, getTrialInfo, hasPlanFeature, hasValidAccess, isPremium } from "@/lib/subscriptions"
import { requireApiKey } from "@/lib/api-auth"

vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ success: true, reset: 0 }) }))

/** `subscriptions` contesta lo que se le pida; el resto de las tablas contesta bien. */
function base(respuesta: { data: unknown; error: unknown }) {
  vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
    const r =
      tabla === "subscriptions" ? respuesta
      : tabla === "api_keys" ? { data: { id: "k", organization_id: "org-1", activo: true, revoked_at: null }, error: null }
      : { data: { id: "org-1", slug: "taller", activo: true, deleted_at: null }, count: 0, error: null }
    const cadena: any = { single: async () => r, maybeSingle: async () => r, then: (ok: any, mal: any) => Promise.resolve(r).then(ok, mal) }
    for (const m of ["select", "eq", "is", "update", "lte"]) cadena[m] = () => cadena
    return cadena
  }) as any)
}

const conLlave = () => requireApiKey(new Request("https://x.test", { headers: { authorization: "Bearer sk_1" } }))

describe("cuando no se puede leer la suscripción", () => {
  beforeEach(() => base({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }))

  it("no dice que el taller no tiene suscripción", async () => {
    await expect(getSubscriptionInfo("org-1")).rejects.toThrow()
  })

  it("no da por vencida la prueba ni bloquea el acceso", async () => {
    await expect(getTrialInfo("org-1")).rejects.toThrow()
    await expect(hasValidAccess("org-1")).rejects.toThrow()
  })

  it("no aplica los límites ni las funciones del plan Free", async () => {
    await expect(checkPlanLimit("org-1", "clientes")).rejects.toThrow()
    await expect(hasPlanFeature("org-1", "cotizaciones_online")).rejects.toThrow()
    await expect(isPremium("org-1")).rejects.toThrow()
  })

  it("la API pública contesta 503, no que la suscripción está inactiva", async () => {
    const { error } = await conLlave()
    expect(error?.status).toBe(503)
    expect((await error!.json()).code).toBe("TEMPORARILY_UNAVAILABLE")
  })
})

describe("cuando el taller de verdad no tiene suscripción", () => {
  beforeEach(() => base({ data: null, error: { code: "PGRST116", message: "0 rows" } }))

  it("sigue bloqueado, como hasta ahora", async () => {
    await expect(getSubscriptionInfo("org-1")).resolves.toBeNull()
    await expect(hasValidAccess("org-1")).resolves.toMatchObject({ hasAccess: false, reason: "trial_expired" })
    await expect(hasPlanFeature("org-1", "cotizaciones_online")).resolves.toBe(false)
    expect((await conLlave()).error?.status).toBe(403)
  })
})

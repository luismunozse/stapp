// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest"
import { isCreemCheckoutEnabled } from "@/lib/creem-mode"

// El modal de upgrade ofrece pagar en USD solo cuando esto da true: con la key
// de sandbox en producción, o sin secreto del webhook, el pago no activaría el
// plan (o lo activaría sin cobrar).
describe("isCreemCheckoutEnabled", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("sin key no está habilitado", () => {
    vi.stubEnv("CREEM_API_KEY", "")
    vi.stubEnv("CREEM_WEBHOOK_SECRET", "whsec")
    expect(isCreemCheckoutEnabled()).toBe(false)
  })

  it("sin secreto del webhook no está habilitado", () => {
    vi.stubEnv("CREEM_API_KEY", "creem_live")
    vi.stubEnv("CREEM_WEBHOOK_SECRET", "")
    expect(isCreemCheckoutEnabled()).toBe(false)
  })

  it("en producción con key de sandbox no está habilitado", () => {
    vi.stubEnv("VERCEL_ENV", "production")
    vi.stubEnv("CREEM_API_KEY", "creem_test_abc")
    vi.stubEnv("CREEM_WEBHOOK_SECRET", "whsec")
    expect(isCreemCheckoutEnabled()).toBe(false)
  })

  it("en producción con key real y secreto está habilitado", () => {
    vi.stubEnv("VERCEL_ENV", "production")
    vi.stubEnv("CREEM_API_KEY", "creem_abc")
    vi.stubEnv("CREEM_WEBHOOK_SECRET", "whsec")
    expect(isCreemCheckoutEnabled()).toBe(true)
  })

  it("en un preview la key de sandbox sirve para probar", () => {
    vi.stubEnv("VERCEL_ENV", "preview")
    vi.stubEnv("CREEM_API_KEY", "creem_test_abc")
    vi.stubEnv("CREEM_WEBHOOK_SECRET", "whsec")
    expect(isCreemCheckoutEnabled()).toBe(true)
  })
})

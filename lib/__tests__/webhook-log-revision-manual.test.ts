import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"
import { finishWebhookEvent, type WebhookEventLog } from "@/lib/webhook-log"

/** Un pago registrado con otra suscripción sin cancelar tiene que aparecer en el panel para revisarlo. */
describe("finishWebhookEvent: revisión manual", () => {
  const update = vi.fn()
  const log: WebhookEventLog = { id: "ev-1", startedAt: 0, input: { provider: "CREEM" } }

  beforeEach(() => {
    update.mockReset().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) })
    vi.mocked(supabaseAdmin.from).mockReturnValue({ update } as never)
  })

  it("marca el evento cuando se pide", async () => {
    await finishWebhookEvent(log, { status: "PROCESSED", requiresManualReview: true })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "PROCESSED", requires_manual_review: true }))
  })

  it("si no se pide no toca la marca: un reintento no borra la que ya estaba", async () => {
    await finishWebhookEvent(log, { status: "PROCESSED" })
    expect(update.mock.calls[0][0]).not.toHaveProperty("requires_manual_review")
  })
})

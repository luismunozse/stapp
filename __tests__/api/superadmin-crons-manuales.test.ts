/** Toda tarea que el panel ofrece correr a mano tiene que poder correr. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CRON_JOBS } from "@/lib/cron-config"

const GETS = Object.fromEntries(CRON_JOBS.map((job) => [job.path, vi.fn()]))

async function correr(path: string) {
  vi.resetModules()
  vi.doMock("@/lib/superadmin-auth", () => ({ requireSuperadmin: vi.fn().mockResolvedValue({ error: null, email: "root@stapp.com.ar" }) }))
  vi.doMock("@/lib/superadmin-audit", () => ({
    createSuperadminAuditLogger: () => ({ exigir: vi.fn().mockResolvedValue({ ok: true, completar: vi.fn() }) }),
  }))
  for (const job of CRON_JOBS) vi.doMock(`@/app${job.path}/route`, () => ({ GET: GETS[job.path] }))
  const { POST } = await import("@/app/api/superadmin/run-cron/route")
  return POST(
    new Request("http://localhost/api/superadmin/run-cron", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }),
    }) as any
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const get of Object.values(GETS)) get.mockImplementation(async () => Response.json({ success: true }))
})

describe("tareas programadas a mano", () => {
  it.each(CRON_JOBS.filter((job) => !job.soloAutomatica).map((job) => [job.id, job.path]))("%s corre", async (_id, path) => {
    const res = await correr(path)
    expect(res.status).toBe(200)
    expect(GETS[path]).toHaveBeenCalledTimes(1)
  })

  it("las que borran datos quedan solo en automático", async () => {
    expect(CRON_JOBS.filter((job) => job.soloAutomatica).map((job) => job.id)).toEqual(["catalogo-pii-purge", "account-deletion-purge"])
    expect((await correr("/api/cron/account-deletion-purge")).status).toBe(400)
    expect(GETS["/api/cron/account-deletion-purge"]).not.toHaveBeenCalled()
  })
})

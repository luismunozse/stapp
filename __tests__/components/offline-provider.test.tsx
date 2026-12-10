/**
 * OfflineProvider (auditoría 2026-12-09, 2.19 y 2.20): le dice a la cola de
 * quién es la sesión, y no arranca dos pasadas de sincronización a la vez.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, act, waitFor } from "@testing-library/react"

const sesion = vi.hoisted(() => ({ value: null as null | { user: { id: string; organizationId: string } } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: sesion.value }) }))

const db = vi.hoisted(() => ({ getPendingCount: vi.fn(), getAllPendingOperations: vi.fn() }))
vi.mock("@/lib/offline/db", () => db)

const sync = vi.hoisted(() => ({
  offlineFetch: vi.fn(),
  syncAllStores: vi.fn(),
  onSyncComplete: vi.fn(() => () => {}),
  onSyncConflict: vi.fn(() => () => {}),
  setOfflineSession: vi.fn(),
  retryOperation: vi.fn(),
  discardOperation: vi.fn(),
}))
vi.mock("@/lib/offline/sync-manager", () => sync)

import { OfflineProvider } from "@/contexts/offline-context"

beforeEach(() => {
  vi.clearAllMocks()
  db.getPendingCount.mockResolvedValue(0)
  db.getAllPendingOperations.mockResolvedValue([])
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true })
  // Con SyncManager presente no corre el intervalo de respaldo de iOS.
  ;(window as any).SyncManager = function SyncManager() {}
})

describe("OfflineProvider", () => {
  it("fija en la cola la sesión actual, y la saca al quedar sin sesión", async () => {
    sesion.value = { user: { id: "user-ana", organizationId: "org-1" } }
    const { rerender } = render(<OfflineProvider>x</OfflineProvider>)

    await waitFor(() =>
      expect(sync.setOfflineSession).toHaveBeenLastCalledWith({ userId: "user-ana", organizationId: "org-1" })
    )

    sesion.value = null
    rerender(<OfflineProvider>x</OfflineProvider>)
    await waitFor(() => expect(sync.setOfflineSession).toHaveBeenLastCalledWith(null))
  })

  it("al entrar con cosas pendientes, intenta enviarlas", async () => {
    sesion.value = { user: { id: "user-ana", organizationId: "org-1" } }
    db.getPendingCount.mockResolvedValue(2)
    sync.syncAllStores.mockResolvedValue({ synced: 2, failed: 0, conflicts: 0, skipped: 0 })

    render(<OfflineProvider>x</OfflineProvider>)

    await waitFor(() => expect(sync.syncAllStores).toHaveBeenCalledTimes(1))
  })

  it("sin nada pendiente no arranca una sincronización al entrar", async () => {
    sesion.value = { user: { id: "user-ana", organizationId: "org-1" } }

    render(<OfflineProvider>x</OfflineProvider>)

    await waitFor(() => expect(db.getPendingCount).toHaveBeenCalled())
    await act(async () => {})
    expect(sync.syncAllStores).not.toHaveBeenCalled()
  })

  it("dos avisos de 'volvió la conexión' seguidos arrancan una sola pasada", async () => {
    sesion.value = { user: { id: "user-ana", organizationId: "org-1" } }
    let terminar: () => void = () => {}
    sync.syncAllStores.mockImplementation(
      () => new Promise((resolve) => (terminar = () => resolve({ synced: 0, failed: 0, conflicts: 0, skipped: 0 })))
    )
    render(<OfflineProvider>x</OfflineProvider>)
    await act(async () => {})

    await act(async () => {
      window.dispatchEvent(new Event("offline"))
      window.dispatchEvent(new Event("online"))
      window.dispatchEvent(new Event("offline"))
      window.dispatchEvent(new Event("online"))
    })

    expect(sync.syncAllStores).toHaveBeenCalledTimes(1)
    await act(async () => terminar())
  })
})

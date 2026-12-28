/**
 * Indicador de la cola offline (auditoría 2026-12-09, 2.20): un ítem que ya no
 * sale solo tiene que poder reintentarse o descartarse, y lo que dejó otra
 * cuenta tiene que verse como tal.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { MAX_RETRIES, STORES, type PendingOperation } from "@/lib/offline/constants"

const estado = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock("@/contexts/offline-context", () => ({ useOffline: () => estado.value }))

import { SyncStatusIndicator } from "@/components/offline/sync-status-indicator"

function op(overrides: Partial<PendingOperation> = {}): PendingOperation {
  return {
    id: 1,
    storeName: STORES.ORDERS,
    url: "/api/ordenes",
    method: "POST",
    body: {},
    tempId: "temp_1",
    createdAt: "2026-12-09T10:00:00.000Z",
    retryCount: 0,
    lastError: null,
    status: "pending",
    description: "Orden - Moto G",
    userId: "user-ana",
    organizationId: "org-1",
    ...overrides,
  }
}

const retryOperation = vi.fn()
const discardOperation = vi.fn()

function montar(ops: PendingOperation[], propiedad: Record<number, string> = {}) {
  const ownershipOf = (o: PendingOperation) => propiedad[o.id!] ?? "propia"
  estado.value = {
    isOnline: true,
    pendingCount: ops.length,
    isSyncing: false,
    pendingOperations: ops,
    needsAttention: ops.filter(
      (o) => o.status === "conflict" || o.retryCount >= MAX_RETRIES || ownershipOf(o) !== "propia"
    ),
    ownershipOf,
    retryOperation,
    discardOperation,
    syncNow: vi.fn(),
  }
  render(<SyncStatusIndicator />)
  // Abre el panel
  fireEvent.click(screen.getAllByRole("button")[0])
}

beforeEach(() => {
  retryOperation.mockReset()
  discardOperation.mockReset()
})

describe("SyncStatusIndicator", () => {
  it("un ítem pendiente normal no ofrece reintentar ni descartar", () => {
    montar([op()])

    expect(screen.getByText("1 pendiente")).toBeInTheDocument()
    expect(screen.queryByText("Reintentar")).toBeNull()
    expect(screen.queryByText("Descartar")).toBeNull()
  })

  it("un ítem abandonado muestra el error y se puede reintentar", () => {
    const abandonado = op({ status: "failed", retryCount: MAX_RETRIES, lastError: "El cliente es requerido" })
    montar([abandonado])

    expect(screen.getByText("1 requiere atención")).toBeInTheDocument()
    expect(screen.getByText("El cliente es requerido")).toBeInTheDocument()

    fireEvent.click(screen.getByText("Reintentar"))
    expect(retryOperation).toHaveBeenCalledWith(abandonado)
  })

  it("descartar pide confirmación antes de borrar", () => {
    const abandonado = op({ status: "failed", retryCount: MAX_RETRIES })
    montar([abandonado])

    fireEvent.click(screen.getByText("Descartar"))
    expect(discardOperation).not.toHaveBeenCalled()
    expect(screen.getByText("¿Descartar? No se puede deshacer.")).toBeInTheDocument()

    fireEvent.click(screen.getByText("Cancelar"))
    expect(discardOperation).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText("Descartar"))
    fireEvent.click(screen.getByText("Sí, descartar"))
    expect(discardOperation).toHaveBeenCalledWith(abandonado)
  })

  it("un conflicto muestra el mensaje del servidor y las dos acciones", () => {
    montar([op({ status: "conflict", lastError: "El turno ya fue convertido a una orden" })])

    expect(screen.getByText("El turno ya fue convertido a una orden")).toBeInTheDocument()
    expect(screen.getByText("Reintentar")).toBeInTheDocument()
    expect(screen.getByText("Descartar")).toBeInTheDocument()
  })

  it("un cliente con teléfono repetido ofrece agregarlo igual", () => {
    const repetido = op({
      storeName: STORES.CLIENTS,
      status: "conflict",
      lastError: "Ya existe un cliente con ese teléfono: Juan",
    })
    montar([repetido])

    expect(screen.queryByText("Reintentar")).toBeNull()
    fireEvent.click(screen.getByText("Agregar igual"))
    expect(retryOperation).toHaveBeenCalledWith(repetido)
  })

  it("lo que dejó otra cuenta se avisa y no se puede reintentar", () => {
    montar([op()], { 1: "ajena" })

    expect(screen.getByText("De otra cuenta")).toBeInTheDocument()
    expect(screen.getByText(/La guardó otra cuenta/)).toBeInTheDocument()
    expect(screen.queryByText("Reintentar")).toBeNull()
    expect(screen.getByText("Descartar")).toBeInTheDocument()
  })

  it("lo que quedó sin cuenta asociada se puede reintentar con la propia", () => {
    const sinDueno = op({ userId: undefined, organizationId: undefined })
    montar([sinDueno], { 1: "sin_dueno" })

    expect(screen.getByText(/sin cuenta asociada/)).toBeInTheDocument()
    fireEvent.click(screen.getByText("Reintentar"))
    expect(retryOperation).toHaveBeenCalledWith(sinDueno)
  })
})

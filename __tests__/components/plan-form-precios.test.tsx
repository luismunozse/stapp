import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { PlanForm } from "@/app/superadmin/planes/_components/plan-form"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const PLAN = {
  nombre: "Profesional", tipo: "PREMIUM" as const, descripcion: null,
  precio_mensual: 19999, precio_anual: 150000, precio_mensual_usd: 14, precio_anual_usd: 107,
  limite_ordenes: null, limite_tecnicos: null, limite_clientes: null, limite_storage_mb: null,
  features: [], feature_flags: {},
}

describe("precios de un plan", () => {
  const pedido = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({ message: "ok" }) }))
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal("fetch", pedido)
  })
  afterEach(() => vi.unstubAllGlobals())

  const escribir = (texto: string) => {
    render(<PlanForm mode="edit" planId="p1" initialData={PLAN} />)
    const campo = screen.getByLabelText("Precio mensual (ARS) *")
    fireEvent.change(campo, { target: { value: texto } })
    fireEvent.submit(campo.closest("form")!)
  }

  it("'25.000' es veinticinco mil", async () => {
    escribir("25.000")
    await waitFor(() => expect(pedido).toHaveBeenCalled())
    expect(JSON.parse(String(pedido.mock.calls[0][1].body))).toMatchObject({ precio_mensual: 25000, precio_anual: 150000 })
  })

  it("un precio que no se entiende no se guarda como 0", async () => {
    escribir("1.2.3")
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/no se entiende/))
    expect(pedido).not.toHaveBeenCalled()
  })
})

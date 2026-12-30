import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { CurrentPlan } from "@/components/billing/current-plan"

vi.mock("@/contexts/currency-context", () => ({
  useCurrency: () => ({ timezone: "America/Argentina/Buenos_Aires" }),
}))

const CALLBACKS = {
  onUpgrade: () => {},
  onRenovar: () => {},
  onCancel: () => {},
  onActivarDebito: () => {},
}

const CANCELADA = {
  id: "sub-1",
  planId: "plan-pro",
  planNombre: "Profesional",
  planTipo: "PREMIUM" as "PREMIUM" | "FREE",
  planSlug: "profesional" as never,
  tierOrder: 2,
  status: "ACTIVE" as const,
  billingPeriod: "MONTHLY" as const,
  paymentProvider: "MERCADOPAGO" as "MERCADOPAGO" | null,
  autoDebito: false,
  currentPeriodEnd: "2026-09-19T12:00:00Z" as string | null,
  trialEnd: null,
  cancelAtPeriodEnd: true,
  limits: { ordenes: null, tecnicos: null, clientes: null, vendedores: null, storageMb: null, sucursales: null },
  features: [],
  featureFlags: {},
}

describe("CurrentPlan — suscripción cancelada", () => {
  it("dice hasta cuándo tiene el Profesional y que después pasa al plan Free", () => {
    render(<CurrentPlan subscription={CANCELADA} {...CALLBACKS} />)
    expect(screen.getByText(/hasta el 19 de septiembre de 2026\..*plan Free/)).toBeTruthy()
  })

  it("cancelada antes del primer cobro no muestra una fecha vacía", () => {
    render(<CurrentPlan subscription={{ ...CANCELADA, currentPeriodEnd: null }} {...CALLBACKS} />)
    expect(screen.queryByText(/null/)).toBeNull()
    expect(screen.getByText(/pasa al plan Free/)).toBeTruthy()
  })

  it("ya en Free no muestra el aviso, aunque la marca haya quedado puesta", () => {
    render(
      <CurrentPlan
        subscription={{ ...CANCELADA, planNombre: "Free", planTipo: "FREE", paymentProvider: null, currentPeriodEnd: null }}
        {...CALLBACKS}
      />
    )
    expect(screen.queryByText("Suscripción cancelada")).toBeNull()
  })
})

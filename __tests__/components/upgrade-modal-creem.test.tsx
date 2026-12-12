// __tests__/components/upgrade-modal-creem.test.tsx
/**
 * La opción de pagar en USD con Creem aparece solo si el servidor la habilita
 * (creemDisponible) y el plan tiene producto en Creem para los dos períodos.
 * Ofrecerla sin eso manda al taller a un checkout que falla.
 */
import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { UpgradeModal } from "@/components/billing/upgrade-modal"

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    return <img {...(props as React.ImgHTMLAttributes<HTMLImageElement>)} />
  },
}))

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }))

vi.mock("@/contexts/modal-context", () => ({
  useModal: () => ({ showError: vi.fn() }),
}))

const planCompleto = {
  slug: "profesional",
  nombre: "Profesional",
  precio_mensual: 19999,
  precio_anual: 149999,
  precio_mensual_usd: 14,
  precio_anual_usd: 107,
  creem_product_id_monthly: "prod_mensual",
  creem_product_id_yearly: "prod_anual",
}

function mockFetch(subscriptions: Record<string, unknown>) {
  global.fetch = vi.fn((url: string) => {
    if (url === "/api/subscriptions") {
      return Promise.resolve({ ok: true, json: async () => subscriptions })
    }
    if (url === "/api/creem/checkout") {
      return Promise.resolve({ ok: true, json: async () => ({ checkoutUrl: "https://creem.test/c" }) })
    }
    return Promise.resolve({ ok: true, json: async () => ({ initPoint: "https://mp.test/pago" }) })
  }) as any
}

function fetchUrls() {
  return (global.fetch as any).mock.calls.map((call: any[]) => call[0])
}

async function esperarPlanes() {
  await waitFor(() => expect(fetchUrls()).toContain("/api/subscriptions"))
  // Deja que se apliquen los setState del fetch de planes.
  await screen.findByText(/Activar Plan Profesional/)
}

describe("UpgradeModal — opción Creem (USD)", () => {
  it("sin creemDisponible no muestra el selector, aunque el plan tenga productos", async () => {
    mockFetch({ plans: [planCompleto], creemDisponible: false })
    render(<UpgradeModal open onClose={vi.fn()} />)
    await esperarPlanes()

    expect(screen.queryByText(/Otros países/)).toBeNull()
    expect(screen.getByText(/Pagás con MercadoPago/)).toBeTruthy()
  })

  it("con creemDisponible pero sin producto anual no muestra el selector", async () => {
    mockFetch({
      plans: [{ ...planCompleto, creem_product_id_yearly: null }],
      creemDisponible: true,
    })
    render(<UpgradeModal open onClose={vi.fn()} />)
    await esperarPlanes()

    expect(screen.queryByText(/Otros países/)).toBeNull()
  })

  it("con todo listo, elegir USD muestra el precio en dólares y pega a /api/creem/checkout", async () => {
    mockFetch({ plans: [planCompleto], creemDisponible: true })
    render(<UpgradeModal open onClose={vi.fn()} />)

    fireEvent.click(await screen.findByText(/Otros países/))

    const boton = screen.getByRole("button", { name: /continuar al pago/i })
    expect(boton.textContent).toContain("USD $14/mes")
    // Creem cobra con su propia recurrencia: no se ofrece pago único / débito.
    expect(screen.queryByText("Pago único")).toBeNull()

    fireEvent.click(boton)
    await waitFor(() => expect(fetchUrls()).toContain("/api/creem/checkout"))
    expect(fetchUrls()).not.toContain("/api/mercadopago/preference")
    expect(fetchUrls()).not.toContain("/api/mercadopago/preapproval")
    await waitFor(() => expect(screen.getByRole("button", { name: /continuar al pago/i })).not.toBeDisabled())
  })

  it("el anual en USD muestra centavos por mes (107/12 = 8,92)", async () => {
    mockFetch({ plans: [planCompleto], creemDisponible: true })
    render(<UpgradeModal open onClose={vi.fn()} />)

    fireEvent.click(await screen.findByText(/Otros países/))

    expect(screen.getByText("USD $8,92")).toBeTruthy()
  })

  it("por defecto sigue siendo MercadoPago en pesos", async () => {
    mockFetch({ plans: [planCompleto], creemDisponible: true })
    render(<UpgradeModal open onClose={vi.fn()} />)
    await screen.findByText(/Otros países/)

    const boton = screen.getByRole("button", { name: /continuar al pago/i })
    expect(boton.textContent).toContain("$19.999/mes")
    expect(boton.textContent).not.toContain("USD")
    fireEvent.click(boton)
    await waitFor(() => expect(fetchUrls()).toContain("/api/mercadopago/preference"))
    await waitFor(() => expect(screen.getByRole("button", { name: /continuar al pago/i })).not.toBeDisabled())
  })
})

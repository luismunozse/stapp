import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

const nav = vi.hoisted(() => ({ query: "" }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(nav.query) }))

import { AvisoPagoUnicoBanner } from "@/components/billing/aviso-pago-unico"

const POR_VENCER = { tipo: "por_vencer", vence: "el 14 de enero", margenHasta: "el 17 de enero", ultimoDia: false } as const
const VENCIDO = { tipo: "vencido", vence: "ayer", margenHasta: "mañana", ultimoDia: true } as const

describe("Aviso de vencimiento de un pago único", () => {
  beforeEach(() => {
    localStorage.clear()
    nav.query = ""
  })

  it("antes de vencer dice cuándo y lleva a renovar", () => {
    render(<AvisoPagoUnicoBanner {...POR_VENCER} />)
    expect(screen.getByRole("status")).toHaveTextContent("Tu plan vence el 14 de enero")
    expect(screen.getByRole("link", { name: "Renovar" })).toHaveAttribute("href", "/configuracion/billing?renovar=true")
  })

  it("vencido dice hasta cuándo puede renovar y qué pasa después", () => {
    render(<AvisoPagoUnicoBanner {...VENCIDO} />)
    expect(screen.getByRole("status")).toHaveTextContent("Tu plan venció ayer")
    expect(screen.getByRole("status")).toHaveTextContent("Renovalo hasta mañana")
    expect(screen.getByRole("status")).toHaveTextContent("plan Free")
  })

  it("el último día del margen no dice 'hasta hoy'", () => {
    render(<AvisoPagoUnicoBanner {...VENCIDO} margenHasta="hoy" />)
    expect(screen.getByRole("status")).toHaveTextContent("Renovalo hoy")
  })

  it("se puede cerrar y vuelve al otro día", () => {
    const { unmount } = render(<AvisoPagoUnicoBanner {...POR_VENCER} />)
    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }))
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    unmount()

    const otra = render(<AvisoPagoUnicoBanner {...POR_VENCER} />)
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    otra.unmount()

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 25 * 3600_000 })
    render(<AvisoPagoUnicoBanner {...POR_VENCER} />)
    vi.useRealTimers()
    expect(screen.getByRole("status")).toBeInTheDocument()
  })

  it("el último día y vencido quedan fijos, aunque antes lo haya cerrado", () => {
    const { unmount } = render(<AvisoPagoUnicoBanner {...POR_VENCER} />)
    fireEvent.click(screen.getByRole("button", { name: "Cerrar aviso" }))
    unmount()
    render(<AvisoPagoUnicoBanner {...POR_VENCER} ultimoDia />)
    expect(screen.getByRole("status")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cerrar aviso" })).not.toBeInTheDocument()
  })

  // El acceso se guarda un minuto: recién vuelto de pagar, un "Renovar" invita a pagar dos veces.
  it.each(["mp_success", "mp_pending", "mp_adhesion", "creem_success"])("recién vuelto de pagar (%s) no se muestra", (param) => {
    nav.query = `${param}=true`
    render(<AvisoPagoUnicoBanner {...VENCIDO} />)
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
  })
})

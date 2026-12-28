import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("next/image", () => ({ default: (props: { alt: string }) => <span>{props.alt}</span> }))

import { Hero } from "@/components/landing/hero"

describe("Hero — precio", () => {
  it("aclara que el piso es pagando el año y muestra el valor mes a mes, con los precios recibidos", () => {
    render(<Hero prices={{ ars: { monthly: 24000, yearly: 180000 }, usd: { monthly: 14, yearly: 107 } }} />)
    const precio = screen.getByText(/pagando el plan anual/)
    expect(precio).toHaveTextContent("Desde $15.000/mes pagando el plan anual, o $24.000 mes a mes")
  })
})

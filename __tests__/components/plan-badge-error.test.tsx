// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { render, renderHook, screen, waitFor } from "@testing-library/react"
import { PlanBadge } from "@/components/billing/plan-badge"
import { useHasFeature } from "@/hooks/use-subscription"

const responder = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: status < 400, status, json: async () => body })))

afterEach(() => vi.unstubAllGlobals())

it("si no se pudo leer el plan, no dice Free", async () => {
  responder(500, { error: "x" })
  const { container } = render(<PlanBadge />)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 20))
  expect(container).toBeEmptyDOMElement()
})

it("un taller Free sigue viendo Free", async () => {
  responder(200, { isPremium: false, planTipo: "FREE", planNombre: "Free" })
  render(<PlanBadge />)
  expect(await screen.findByText("Free")).toBeInTheDocument()
})

it("una función del plan solo se cierra con un no confirmado", async () => {
  responder(500, {})
  const conError = renderHook(() => useHasFeature("cotizaciones_online"))
  await waitFor(() => expect(conError.result.current.loading).toBe(false))
  expect(conError.result.current.hasFeature).toBe(true)

  responder(200, { featureFlags: {} })
  const sinFuncion = renderHook(() => useHasFeature("cotizaciones_online"))
  await waitFor(() => expect(sinFuncion.result.current.loading).toBe(false))
  expect(sinFuncion.result.current.hasFeature).toBe(false)
})

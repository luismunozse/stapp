import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, render, screen } from "@testing-library/react"
import { toast } from "sonner"
import { Avisos } from "@/components/shared/avisos"
import { avisoParaLeer } from "@/components/shared/aviso-para-leer"

const avanzar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const alFrente = () => document.querySelector('[data-sonner-toast][data-front="true"]')?.textContent

describe("avisoParaLeer", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(async () => {
    act(() => { toast.dismiss() })
    await avanzar(1000)
    vi.useRealTimers()
  })

  it("queda al frente cuando se van los avisos que lo taparon", async () => {
    render(<Avisos closeButton />)
    act(() => {
      avisoParaLeer("El stock no se descontó")
      toast.success("Estado actualizado")
      toast("Orden #83 - Entregado", { duration: 5000 })
    })
    await avanzar(100)
    expect(alFrente()).toContain("Orden #83")

    await avanzar(30_000)
    expect(screen.queryByText("Estado actualizado")).toBeNull()
    expect(alFrente()).toContain("El stock no se descontó")
  })

  it("varios mensajes van en un solo aviso", async () => {
    render(<Avisos closeButton />)
    act(() => avisoParaLeer("Orden 1: revisá el stock", "Orden 2: revisá el stock"))
    await avanzar(100)

    expect(document.querySelectorAll("[data-sonner-toast]")).toHaveLength(1)
    expect(alFrente()).toContain("Orden 1: revisá el stock")
    expect(alFrente()).toContain("Orden 2: revisá el stock")
  })

  it("sin mensajes no muestra nada", async () => {
    render(<Avisos closeButton />)
    act(() => avisoParaLeer())
    await avanzar(100)
    expect(document.querySelector("[data-sonner-toast]")).toBeNull()
  })
})

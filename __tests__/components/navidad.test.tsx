import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, waitFor } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { STAppLogo } from "@/components/shared/stapp-logo"
import { BusinessLogo } from "@/components/shared/business-logo"
import { GuirnaldaNavidad, NieveNavidad } from "@/components/shared/navidad"

const enFecha = (iso: string) => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(iso))
}

describe("decoración navideña", () => {
  beforeEach(() => enFecha("2026-12-24T12:00:00-03:00"))
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("el logo de STApp lleva gorro y luces", () => {
    const { container } = render(<STAppLogo />)
    expect(container.querySelector(".navidad-gorro")).not.toBeNull()
    expect(container.querySelector(".navidad-luces")).not.toBeNull()
  })

  it("fuera de fecha no hay ningún adorno", () => {
    enFecha("2027-01-07T12:00:00-03:00")
    const { container } = render(<><STAppLogo /><GuirnaldaNavidad /><NieveNavidad /></>)
    expect(container.querySelector("[class*='navidad']")).toBeNull()
  })

  it("el servidor no los dibuja: la landing es estática y el HTML puede ser de otra fecha", () => {
    expect(renderToString(<><STAppLogo /><GuirnaldaNavidad /><NieveNavidad /></>)).not.toContain("navidad")
  })

  it("el logo propio del taller queda como está", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      json: async () => ({ hasLogo: true, logoUrl: "https://example.com/l.png", nombreEmpresa: "Mi Taller" }),
    })))
    const { container } = render(<BusinessLogo />)
    await waitFor(() => expect(container.querySelector("img")).not.toBeNull())
    expect(container.querySelector("[class*='navidad']")).toBeNull()
  })

  it("guirnalda y nieve no reciben clics ni las lee el lector de pantalla", () => {
    const { container } = render(<><GuirnaldaNavidad /><NieveNavidad /></>)
    expect(container.children).toHaveLength(2)
    for (const el of Array.from(container.children)) {
      expect(el.getAttribute("aria-hidden")).toBe("true")
      expect(el.className).toContain("pointer-events-none")
    }
  })
})

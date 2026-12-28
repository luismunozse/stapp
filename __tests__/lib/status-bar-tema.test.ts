import { beforeEach, describe, expect, it, vi } from "vitest"
import config from "@/capacitor.config"

const { StatusBar } = vi.hoisted(() => ({ StatusBar: { setStyle: vi.fn(), setBackgroundColor: vi.fn() } }))
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }))
// Valores reales del plugin: DARK = texto claro para fondos oscuros, LIGHT = texto oscuro para fondos claros.
vi.mock("@capacitor/status-bar", () => ({ StatusBar, Style: { Dark: "DARK", Light: "LIGHT", Default: "DEFAULT" } }))

import { syncStatusBarToTheme } from "@/lib/capacitor"

describe("hora y batería del celular según el tema", () => {
  beforeEach(() => vi.clearAllMocks())

  it("con el tema claro van en oscuro (se veían blancas sobre blanco)", async () => {
    await syncStatusBarToTheme(false)
    expect(StatusBar.setStyle).toHaveBeenCalledWith({ style: "LIGHT" })
  })

  it("con el tema oscuro van en claro", async () => {
    await syncStatusBarToTheme(true)
    expect(StatusBar.setStyle).toHaveBeenCalledWith({ style: "DARK" })
  })

  it("al abrir, sobre el fondo blanco inicial, van en oscuro", () => {
    expect(config.plugins?.StatusBar?.backgroundColor).toBe("#ffffff")
    expect(config.plugins?.StatusBar?.style).toBe("LIGHT")
  })
})

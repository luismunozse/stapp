import { readFileSync } from "fs"
import { describe, it, expect, vi, afterEach } from "vitest"
import { vibrarConfirmacion } from "@/lib/vibrar"

const poner = (value: unknown) => Object.defineProperty(navigator, "vibrate", { value, configurable: true })

describe("vibrarConfirmacion", () => {
  afterEach(() => { delete (navigator as { vibrate?: unknown }).vibrate })

  it("da un solo toque corto", () => {
    const vibrate = vi.fn()
    poner(vibrate)
    vibrarConfirmacion()
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(40)
  })

  it("no rompe donde no existe o está bloqueado", () => {
    expect(() => vibrarConfirmacion()).not.toThrow()
    poner(() => { throw new Error("bloqueado") })
    expect(() => vibrarConfirmacion()).not.toThrow()
  })

  it("la app de Android pide el permiso", () => {
    expect(readFileSync("android/app/src/main/AndroidManifest.xml", "utf8")).toContain("android.permission.VIBRATE")
  })
})

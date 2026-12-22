import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderHook, waitFor } from "@testing-library/react"

const { push, getInfo, plataforma } = vi.hoisted(() => ({
  push: { requestPermissions: vi.fn(), register: vi.fn(), addListener: vi.fn() },
  getInfo: vi.fn(),
  plataforma: { nativa: true },
}))
const session = { user: { id: "u1" } }

vi.mock("@capacitor/push-notifications", () => ({ PushNotifications: push }))
vi.mock("@capacitor/app", () => ({ App: { getInfo } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/lib/capacitor", () => ({
  isNativePlatform: () => plataforma.nativa,
  getPlatform: () => "android",
}))

import { usePushNotifications } from "@/hooks/use-push-notifications"

// register() en una app compilada sin google-services.json no devuelve un
// error: Android la cierra. La 4 (1.1.0) de Play salió así y se cerraba cada
// vez que se abría con la sesión iniciada.
describe("usePushNotifications según la versión instalada", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    plataforma.nativa = true
    push.requestPermissions.mockResolvedValue({ receive: "granted" })
    push.register.mockResolvedValue(undefined)
    push.addListener.mockResolvedValue({ remove: vi.fn() })
  })

  const asentar = () => new Promise((r) => setTimeout(r, 50))

  it.each(["1", "2", "3", "4"])("la versión %s no pide permiso ni registra", async (build) => {
    getInfo.mockResolvedValue({ build })
    renderHook(() => usePushNotifications())
    await waitFor(() => expect(getInfo).toHaveBeenCalled())
    await asentar()
    expect(push.requestPermissions).not.toHaveBeenCalled()
    expect(push.register).not.toHaveBeenCalled()
  })

  it.each([
    ["no se puede leer la versión", () => getInfo.mockRejectedValue(new Error("x"))],
    ["la versión no es un número", () => getInfo.mockResolvedValue({ build: "" })],
  ])("si %s tampoco registra", async (_caso, preparar) => {
    preparar()
    renderHook(() => usePushNotifications())
    await waitFor(() => expect(getInfo).toHaveBeenCalled())
    await asentar()
    expect(push.register).not.toHaveBeenCalled()
  })

  it.each(["5", "12"])("la versión %s registra como siempre", async (build) => {
    getInfo.mockResolvedValue({ build })
    renderHook(() => usePushNotifications())
    await waitFor(() => expect(push.register).toHaveBeenCalledTimes(1))
  })

  it("en la web no hace nada", async () => {
    plataforma.nativa = false
    renderHook(() => usePushNotifications())
    await asentar()
    expect(getInfo).not.toHaveBeenCalled()
    expect(push.register).not.toHaveBeenCalled()
  })
})

import { describe, it, expect, vi, beforeEach } from "vitest"
import { montarSupabaseEnMemoria } from "../../../__tests__/helpers/supabase-memoria"
import { centralConectado, whatsappConectado } from "../conectado"

const central = (extra: Record<string, unknown> = {}) => ({
  organization_id: "org-1", provider: "evolution", is_configured: true, is_verified: false, evolution_connection_state: "open", ...extra,
})
const sucursal = (extra: Record<string, unknown> = {}) => ({
  id: "s1", organization_id: "org-1", activo: true, evolution_connection_state: "open", ...extra,
})

describe("centralConectado", () => {
  it.each([
    ["por QR y conectado", central(), true],
    ["por QR y desconectado", central({ evolution_connection_state: "close" }), false],
    ["por Meta y verificado", central({ provider: "meta", is_verified: true }), true],
    ["por Meta sin verificar", central({ provider: "meta" }), false],
    ["a medio configurar", central({ is_configured: false }), false],
    ["sin configurar", null, false],
  ])("%s", (_caso, config, esperado) => expect(centralConectado(config)).toBe(esperado))
})

describe("whatsappConectado", () => {
  beforeEach(() => vi.clearAllMocks())

  it("alcanza con el central", async () => {
    montarSupabaseEnMemoria({ whatsapp_config: [central()], sucursal_whatsapp_config: [] })
    expect(await whatsappConectado("org-1")).toBe(true)
  })

  it("alcanza con una sucursal", async () => {
    montarSupabaseEnMemoria({ whatsapp_config: [], sucursal_whatsapp_config: [sucursal()] })
    expect(await whatsappConectado("org-1")).toBe(true)
  })

  it("no cuenta la de otro negocio ni una apagada", async () => {
    montarSupabaseEnMemoria({
      whatsapp_config: [central({ organization_id: "org-2" })],
      sucursal_whatsapp_config: [sucursal({ activo: false }), sucursal({ id: "s2", organization_id: "org-2" })],
    })
    expect(await whatsappConectado("org-1")).toBe(false)
  })

  it("si no se pudo leer, no afirma que falta conectar", async () => {
    montarSupabaseEnMemoria(
      { whatsapp_config: [], sucursal_whatsapp_config: [] },
      { errorDeLectura: { sucursal_whatsapp_config: { code: "57014", message: "timeout" } } },
    )
    expect(await whatsappConectado("org-1")).toBeNull()
  })
})

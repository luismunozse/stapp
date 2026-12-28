// @vitest-environment node
/** GET /api/notificaciones: el enlace para mandar a mano un WhatsApp que STApp no pudo enviar. */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockSupabaseFrom, mockAuthSuccess, createGetRequest, parseResponse } from "./helpers"

import { GET } from "@/app/api/notificaciones/route"

const URL_WA = "https://wa.me/5493515551234?text=hola"
const fila = (extra: Record<string, unknown> = {}) => ({
  id: "l1",
  canal: "WHATSAPP",
  estado: "PENDIENTE",
  destinatario: "3515551234",
  metadata: { whatsappUrl: URL_WA, interno: "x" },
  ...extra,
})

function montar(filas: unknown[], veTelefono = true) {
  mockSupabaseFrom({
    notification_logs: createChainMock(filas),
    ordenes_servicio: createChainMock({ sucursal_id: "s1", tecnico_id: "u1" }),
    organizations: createChainMock({ tecnicos_ven_telefono_clientes: veTelefono }),
  })
}

const pedir = async () =>
  (await parseResponse(await GET(createGetRequest("http://localhost:3000/api/notificaciones?ordenId=o1")))).body

describe("GET /api/notificaciones: avisos sin enviar", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", userId: "adm" })
  })

  it("trae el enlace del pendiente y no el resto de los datos internos", async () => {
    montar([fila()])
    const [aviso] = await pedir()
    expect(aviso.whatsappUrl).toBe(URL_WA)
    expect(aviso).not.toHaveProperty("metadata")
  })

  it("lo lee también si la base lo devuelve como texto", async () => {
    montar([fila({ metadata: JSON.stringify({ whatsappUrl: URL_WA }) })])
    expect((await pedir())[0].whatsappUrl).toBe(URL_WA)
  })

  it("no lo ofrece en uno ya enviado", async () => {
    montar([fila({ estado: "ENVIADO" })])
    expect((await pedir())[0]).not.toHaveProperty("whatsappUrl")
  })

  // El enlace y el destinatario llevan el número, que el taller puede ocultarle al técnico.
  it("a un técnico sin permiso para ver teléfonos no le llega el número", async () => {
    mockAuthSuccess({ role: "TECNICO", userId: "u1", sucursalId: "s1" })
    montar([fila()], false)
    expect(JSON.stringify(await pedir())).not.toContain("3515551234")
  })
})

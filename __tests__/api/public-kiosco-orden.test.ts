/**
 * Revisión 2026-12-23, tanda 2: el kiosco traía las 50 órdenes más nuevas, así
 * que un equipo listo para retirar podía no aparecer nunca.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, parseResponse } from "./helpers"

import { supabaseAdmin } from "@/lib/supabase"
import { GET } from "@/app/api/public/kiosco/[token]/route"

const orden = (id: string, estado: string) => ({
  id, estado, numero_orden: 1, codigo_orden: id, dispositivo: "iPhone", tipo_dispositivo: "CELULAR",
  marca: null, fecha_ingreso: "2026-12-01T12:00:00Z", clientes: { nombre: "Ana Pérez" },
})

function preparar(config: Record<string, unknown> = {}, errorListas: unknown = null) {
  const listas = createChainMock([orden("lista", "REPARADO")], errorListas)
  const resto = createChainMock([orden("vieja", "RECIBIDO"), orden("nueva", "RECIBIDO")])
  const colas = [listas, resto]
  vi.mocked(supabaseAdmin.from).mockImplementation((tabla: string) =>
    (tabla === "kiosk_tokens"
      ? createChainMock({ id: "k", name: "TV", config, organization_id: "org-1", organizations: { nombre: "Taller" } })
      : colas.shift()) as any
  )
  return { listas, resto }
}

const pedir = async () =>
  parseResponse(await GET(new Request("http://localhost/x"), { params: Promise.resolve({ token: "tok" }) }))

describe("GET /api/public/kiosco/[token]", () => {
  beforeEach(() => vi.clearAllMocks())

  it("manda primero lo listo para retirar y después el resto por antigüedad", async () => {
    const { listas, resto } = preparar()
    const { body } = await pedir()
    expect(body.ordenes.map((o: { id: string }) => o.id)).toEqual(["lista", "vieja", "nueva"])
    expect(listas.in).toHaveBeenCalledWith("estado", ["REPARADO", "SIN_FALLA_DETECTADA"])
    expect(resto.order).toHaveBeenCalledWith("fecha_ingreso", { ascending: true })
  })

  it("las dos consultas quedan dentro del negocio del kiosco", async () => {
    const { listas, resto } = preparar()
    await pedir()
    expect(listas.eq).toHaveBeenCalledWith("organization_id", "org-1")
    expect(resto.eq).toHaveBeenCalledWith("organization_id", "org-1")
  })

  it("respeta los estados elegidos en la configuración", async () => {
    const { listas, resto } = preparar({ filter_estados: ["EN_REPARACION"] })
    await pedir()
    expect(listas.in).toHaveBeenCalledWith("estado", ["EN_REPARACION"])
    expect(resto.in).toHaveBeenCalledWith("estado", ["EN_REPARACION"])
  })

  it("si la consulta falla no dice que no hay órdenes", async () => {
    preparar({}, { message: "timeout" })
    expect((await pedir()).status).toBe(500)
  })
})

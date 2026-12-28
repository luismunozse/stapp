/**
 * Un error de la base al leer la configuración tiene que llegar a la pantalla
 * como error. Antes estas rutas contestaban 200 con valores de relleno y el
 * siguiente "Guardar" los escribía encima de los datos reales (1.4).
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { createChainMock, mockAuthSuccess } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

import { GET as getRecargos } from "@/app/api/configuracion/recargos-metodo/route"
import { GET as getAvisos } from "@/app/api/notificaciones/config/route"
import { GET as getCaja } from "@/app/api/configuracion/caja/route"
import { GET as getDanos } from "@/app/api/configuracion/danos/route"
import { GET as getIngresos } from "@/app/api/configuracion/ingresos/route"
import { GET as getGarantias } from "@/app/api/configuracion/garantias/route"

describe("configuración: la base no responde", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN" })
  })

  it.each([
    ["recargos por método", () => getRecargos(new Request("http://localhost/api/configuracion/recargos-metodo"))],
    ["avisos y plantillas", () => getAvisos()],
    ["caja", () => getCaja()],
    ["estado físico", () => getDanos()],
    ["ingresos", () => getIngresos()],
    ["garantías", () => getGarantias()],
  ])("%s responde 500, no valores de relleno", async (_nombre, leer) => {
    vi.mocked(supabaseAdmin.from).mockImplementation(
      () => createChainMock(null, { code: "57014", message: "canceling statement due to statement timeout" }) as any
    )
    expect((await leer()).status).toBe(500)
  })
})

// @vitest-environment node
/**
 * Borrar una orden se lleva en cascada sus cobros, remitos y garantías: la plata desaparecía de la
 * caja y de los reportes sin aviso, y el cargo de cuenta corriente quedaba apuntando a nada.
 * DELETE /api/ordenes/[id] tiene que negarse y decir qué hacer.
 */
import { describe, it, expect, vi } from "vitest"
import { mockAuthSuccess, parseResponse } from "./helpers"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/audit", () => ({
  createAuditLogger: vi.fn(() => ({ update: vi.fn(), delete: vi.fn() })),
  diffObjects: vi.fn().mockReturnValue({ before: {}, after: {} }),
}))
vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn() }))
vi.mock("@/lib/webhooks/dispatcher", () => ({ emitWebhookEvent: vi.fn() }))

import { DELETE } from "@/app/api/ordenes/[id]/route"

const CARGO = {
  id: "cc-1",
  organization_id: "org-1",
  tipo: "CARGO",
  referencia_tipo: "ORDEN",
  referencia_id: "o-1",
  revertido_at: null,
}

function montar(cambios: Record<string, unknown> = {}, cuentaCorriente: Array<Record<string, unknown>> = [], opciones = {}) {
  vi.clearAllMocks()
  mockAuthSuccess({ role: "ADMIN", userId: "adm" })
  return montarSupabaseEnMemoria(
    {
      ordenes_servicio: [
        {
          id: "o-1",
          organization_id: "org-1",
          numero_orden: 11,
          sucursal_id: null,
          tecnico_id: null,
          estado: "REPARADO",
          cobros_orden: [],
          notas_credito: [],
          ...cambios,
        },
      ],
      cuenta_corriente: cuentaCorriente,
      users: [{ id: "adm", organization_id: "org-1", role: "ADMIN" }],
      organizations: [{ id: "org-1", tecnicos_toman_ordenes: false }],
    },
    opciones,
  )
}

const borrar = async () =>
  parseResponse(
    await DELETE(new Request("http://localhost:3000/api/ordenes/o-1", { method: "DELETE" }), {
      params: Promise.resolve({ id: "o-1" }),
    }),
  )

describe("DELETE /api/ordenes/[id] con plata registrada", () => {
  it("con un cobro vigente se niega y manda a anularlo", async () => {
    const mem = montar({ cobros_orden: [{ id: "c-1", anulado: false }] })

    const { status, body } = await borrar()

    expect(status).toBe(409)
    expect(body.error).toMatch(/cobros registrados/)
    expect(body.error).toMatch(/anulalos/i)
    expect(mem.escrituras).toEqual([])
    expect(mem.filas("ordenes_servicio")).toHaveLength(1)
  })

  // Los cobros de una orden entregada no se pueden anular (cobros/route.ts): mandar a hacerlo es
  // mandar a una puerta cerrada.
  it.each(["ENTREGADO", "ENTREGADO_SIN_REPARACION"])("%s con cobros: no propone anularlos, porque no se puede", async (estado) => {
    const mem = montar({ estado, cobros_orden: [{ id: "c-1", anulado: false }] })

    const { status, body } = await borrar()

    expect(status).toBe(409)
    expect(body.error).toMatch(/entregada/)
    expect(body.error).not.toMatch(/anulalos/i)
    expect(mem.escrituras).toEqual([])
  })

  it("cargada a la cuenta corriente del cliente: manda a revertir el cargo", async () => {
    const mem = montar({ estado: "ENTREGADO" }, [CARGO])

    const { status, body } = await borrar()

    expect(status).toBe(409)
    expect(body.error).toMatch(/cuenta corriente/)
    expect(mem.escrituras).toEqual([])
  })

  it("con una nota de crédito lo dice, en vez del error genérico de la base", async () => {
    const mem = montar({ notas_credito: [{ id: "nc-1", anulada: true }] })

    const { status, body } = await borrar()

    expect(status).toBe(409)
    expect(body.error).toMatch(/nota de crédito/)
    expect(mem.escrituras).toEqual([])
  })

  it.each([
    ["sin plata", {}, []],
    ["con el cobro anulado", { cobros_orden: [{ id: "c-1", anulado: true }] }, []],
    ["con el cargo ya revertido", {}, [{ ...CARGO, revertido_at: "2026-12-01T00:00:00Z" }]],
    ["con el cargo de otra orden", {}, [{ ...CARGO, referencia_id: "o-2" }]],
    ["con el cargo de otro negocio", {}, [{ ...CARGO, organization_id: "org-2" }]],
  ] as Array<[string, Record<string, unknown>, Array<Record<string, unknown>>]>)("%s se elimina como siempre", async (_caso, cambios, cc) => {
    const mem = montar(cambios, cc)

    expect((await borrar()).status).toBe(200)
    expect(mem.filas("ordenes_servicio")).toEqual([])
  })

  it("si no se puede leer la cuenta corriente, no borra", async () => {
    const registro = vi.spyOn(console, "error").mockImplementation(() => {})
    const mem = montar({}, [CARGO], { errorDeLectura: { cuenta_corriente: { code: "57014", message: "timeout" } } })

    expect((await borrar()).status).toBe(500)
    expect(mem.escrituras).toEqual([])
    registro.mockRestore()
  })

  it("si otro registro depende de la orden, lo explica", async () => {
    montar()
    const original = vi.mocked(supabaseAdmin.from).getMockImplementation()!
    vi.mocked(supabaseAdmin.from).mockImplementation(((tabla: string) => {
      const t = (original as any)(tabla)
      if (tabla !== "ordenes_servicio") return t
      const fallo: any = { eq: () => fallo, then: (ok: any) => ok({ data: null, error: { code: "23503", message: "fk" } }) }
      return new Proxy(t, { get: (o, k) => (k === "delete" ? () => fallo : (o as any)[k]) })
    }) as any)

    const { status, body } = await borrar()

    expect(status).toBe(409)
    expect(body.error).toMatch(/re-ingreso/i)
  })
})

// @vitest-environment node
/**
 * El cliente rechazaba o aprobaba desde el enlace del presupuesto, la página le decía que el taller
 * ya estaba avisado, y al taller no le llegaba nada.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { montarSupabaseEnMemoria } from "../helpers/supabase-memoria"
import { createPostRequest, parseResponse } from "./helpers"

vi.mock("@/lib/notifications/queue", () => ({ queueNotification: vi.fn().mockResolvedValue(undefined) }))

import { queueNotification } from "@/lib/notifications/queue"
import { POST as aprobar } from "@/app/api/public/cotizaciones/[token]/aprobar/route"
import { POST as rechazar } from "@/app/api/public/cotizaciones/[token]/rechazar/route"

const TOKEN = "e".repeat(32)
const FIRMA = { firmaAprobacion: "data:image/png;base64,abc", firmaMime: "image/png" }
const usuario = (id: string, rol: string, extra: Record<string, unknown> = {}) => ({
  id, rol, organization_id: "org-1", deleted_at: null, acceso_bloqueado_at: null, created_at: "2026-01-01", ...extra,
})

function montar(cotizacion: Record<string, unknown> = {}, orden: Record<string, unknown> = {}) {
  return montarSupabaseEnMemoria({
    cotizaciones: [{
      id: "cot-1", public_token: TOKEN, organization_id: "org-1", estado: "ENVIADA", tipo: "ORDEN", orden_id: null, total: 150000,
      revision_de: null, veredicto: null, deleted_at: null, numero_cotizacion: "P-12", created_by: "vendedor", cliente_id: "cli-1",
      clientes: { nombre: "Ana" }, organizations: { moneda: "ARS" }, ...cotizacion,
    }],
    items_cotizacion: [{ id: "i1", cotizacion_id: "cot-1" }],
    ordenes_servicio: [{
      id: "ord-1", organization_id: "org-1", estado: "PRESUPUESTADO", sucursal_id: null, cliente_id: "cli-1", numero_orden: 7,
      dispositivo: "iPhone", public_token: null, clientes: null, organizations: null, ...orden,
    }],
    users: [
      usuario("admin", "ADMIN"),
      usuario("vendedor", "VENDEDOR"),
      usuario("otro-vendedor", "VENDEDOR"),
      usuario("admin-dado-de-baja", "ADMIN", { deleted_at: "2026-01-01" }),
      usuario("admin-ajeno", "ADMIN", { organization_id: "org-2" }),
    ],
  })
}

const pedir = async (ruta: typeof aprobar, body: unknown) =>
  (await parseResponse(await ruta(createPostRequest(body as any), { params: Promise.resolve({ token: TOKEN }) }))).status

type Montado = ReturnType<typeof montarSupabaseEnMemoria>
const avisos = ({ escrituras }: Montado) =>
  escrituras.filter((e) => e.tabla === "user_notifications").flatMap((e) => e.carga as Record<string, any>[])

describe("El taller se entera de lo que respondió el cliente", () => {
  beforeEach(() => vi.clearAllMocks())

  it("rechazo: avisa a los administradores y a quien hizo el presupuesto, con el motivo", async () => {
    const m = montar()
    expect(await pedir(rechazar, { motivo: "Muy caro" })).toBe(200)
    const lista = avisos(m)
    expect(lista.map((a) => a.user_id).sort()).toEqual(["admin", "vendedor"])
    expect(lista[0]).toMatchObject({ organization_id: "org-1", title: "Presupuesto P-12 rechazado", action_url: "/cotizaciones/cot-1" })
    expect(lista[0].body).toMatch(/^Ana · \$\s150\.000,00\. Motivo: Muy caro$/)
  })

  it("rechazo de un presupuesto con orden: también avisa", async () => {
    const m = montar({ orden_id: "ord-1" })
    expect(await pedir(rechazar, {})).toBe(200)
    expect(avisos(m)).toHaveLength(2)
    expect(avisos(m)[0].body).not.toContain("Motivo")
  })

  it("aprobación sin orden: avisa", async () => {
    const m = montar()
    expect(await pedir(aprobar, FIRMA)).toBe(200)
    expect(avisos(m).map((a) => a.title)).toEqual(["Presupuesto P-12 aprobado", "Presupuesto P-12 aprobado"])
  })

  it("aprobación con orden: ya sale el aviso de la orden, no lo repite", async () => {
    const m = montar({ orden_id: "ord-1" })
    expect(await pedir(aprobar, FIRMA)).toBe(200)
    expect(queueNotification).toHaveBeenCalledTimes(1)
    expect(avisos(m)).toEqual([])
  })

  // La orden siguió su curso (por ejemplo, ya está en reparación): no cambia de estado ni avisa sola.
  it("aprobación con una orden que ya avanzó: avisa", async () => {
    const m = montar({ orden_id: "ord-1" }, { estado: "EN_REPARACION" })
    expect(await pedir(aprobar, FIRMA)).toBe(200)
    expect(queueNotification).not.toHaveBeenCalled()
    expect(avisos(m)).toHaveLength(2)
  })

  // Es una ruta sin sesión: el texto que llega se guarda y se muestra al taller.
  it("recorta un motivo larguísimo e ignora uno que no es texto", async () => {
    const m = montar()
    await pedir(rechazar, { motivo: "a".repeat(5000) })
    const guardado = m.escrituras.find((e) => e.tabla === "cotizaciones")!.carga as Record<string, string>
    expect(guardado.motivo_rechazo).toHaveLength(500)

    const otro = montar()
    expect(await pedir(rechazar, { motivo: { a: 1 } })).toBe(200)
    expect((otro.escrituras.find((e) => e.tabla === "cotizaciones")!.carga as Record<string, unknown>).motivo_rechazo).toBeNull()
  })
})

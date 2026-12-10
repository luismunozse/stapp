/**
 * Auditoría 2026-12-09: capture-lead (público) pisaba leads ajenos. Quien
 * conocía el email de un lead le cambiaba nombre, teléfono, score y notas.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { supabaseAdmin } from "@/lib/supabase"

vi.mock("@/lib/email", () => ({
  sendNewLeadNotification: vi.fn().mockResolvedValue(undefined),
}))

import { upsertLeadFromConversation, soloCamposVacios } from "@/lib/chatbot/upsert-lead"

const updates: Array<{ table: string; payload: any }> = []
const inserts: Array<{ table: string; payload: any }> = []

function wire(opts: { conversacion: any; lead: any }) {
  updates.length = 0
  inserts.length = 0
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    const chain: any = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      update: vi.fn((payload: any) => {
        updates.push({ table, payload })
        return chain
      }),
      insert: vi.fn((payload: any) => {
        inserts.push({ table, payload })
        return chain
      }),
      maybeSingle: vi.fn().mockResolvedValue({
        data: table === "chatbot_conversaciones" ? opts.conversacion : opts.lead,
        error: null,
      }),
      single: vi.fn().mockResolvedValue({ data: { id: "lead-nuevo" }, error: null }),
    }
    chain.then = (resolve: any, reject?: any) => Promise.resolve({ data: null, error: null }).then(resolve, reject)
    return chain
  })
}

const LEAD_AJENO = {
  id: "lead-ajeno",
  nombre: "Carla Ruiz",
  email: "carla@taller.com",
  telefono: "3515550000",
  empresa: null,
  interes: "Plan Profesional",
  plan_interes: null,
  score: 40,
  cantidad_tecnicos: null,
  ciudad: "",
  sistema_actual: null,
  urgencia: null,
  resumen_conversacion: "Habló con ventas el lunes",
}

describe("upsertLeadFromConversation con un lead que ya existía", () => {
  beforeEach(() => vi.clearAllMocks())

  it("no pisa nombre, teléfono, score ni notas: solo completa lo vacío", async () => {
    wire({ conversacion: { id: "conv-1", lead_id: null, session_id: "s1" }, lead: LEAD_AJENO })

    const r = await upsertLeadFromConversation("conv-1", "s1", {
      nombre: "Atacante",
      email: "carla@taller.com",
      telefono: "1100000000",
      empresa: "Empresa Nueva",
      interes: "spam",
      score: 85,
      ciudad: "Córdoba",
    })

    expect(r).toMatchObject({ leadId: "lead-ajeno", created: false })
    const enLeads = updates.filter((u) => u.table === "leads")
    expect(enLeads).toHaveLength(1)
    expect(enLeads[0].payload).toEqual({ empresa: "Empresa Nueva", ciudad: "Córdoba" })
    expect(inserts).toHaveLength(0)
  })

  it("si no hay nada vacío que completar, no escribe el lead", async () => {
    wire({
      conversacion: { id: "conv-1", lead_id: null, session_id: "s1" },
      lead: { ...LEAD_AJENO, empresa: "Taller Ruiz", ciudad: "Rosario" },
    })

    await upsertLeadFromConversation("conv-1", "s1", { nombre: "Otro", email: "carla@taller.com", empresa: "X" })

    expect(updates.filter((u) => u.table === "leads")).toHaveLength(0)
  })

  it("el lead de la propia conversación se sigue actualizando normalmente", async () => {
    wire({ conversacion: { id: "conv-1", lead_id: "lead-propio", session_id: "s1" }, lead: { score: 10 } })

    await upsertLeadFromConversation("conv-1", "s1", { nombre: "Carla Ruiz", telefono: "3515551111" })

    expect(updates.find((u) => u.table === "leads")!.payload).toMatchObject({
      nombre: "Carla Ruiz",
      telefono: "3515551111",
    })
  })
})

describe("soloCamposVacios", () => {
  it("trata null, undefined y cadena vacía como vacío; 0 es un valor", () => {
    expect(soloCamposVacios({ a: "x", b: "y", c: "z", d: 5 }, { a: null, b: "", c: "ya", d: 0 })).toEqual({
      a: "x",
      b: "y",
    })
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createChainMock } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

// Resultado por canal que devuelve el envío real (lib/notifications/send-direct.ts).
const SALIO = { email: null, whatsapp: "ENVIADO" } as const

vi.mock("@/lib/notifications/queue", () => ({
  queueNotification: vi.fn(),
}))

vi.mock("@/lib/cron-auth", () => ({
  requireCronAuth: vi.fn(() => null),
}))

import { GET } from "@/app/api/cron/recordatorios/route"
import { queueNotification } from "@/lib/notifications/queue"

const mockOrg = {
  id: "org-1",
  nombre: "Taller Test",
  nombre_mostrar: "Taller Test SA",
  slug: "taller-test",
  dias_recordatorio: 3,
  notificaciones_email: false,
  notificaciones_whatsapp: true,
  moneda: "ARS",
  zona_horaria: "America/Argentina/Buenos_Aires",
}

const mockOrgCostaRica = {
  ...mockOrg,
  id: "org-cr",
  slug: "celulares-cr",
  moneda: "USD",
  zona_horaria: "America/Costa_Rica",
}

const mockOrden = {
  id: "orden-1",
  numero_orden: 42,
  dispositivo: "iPhone 13",
  public_token: "tok-abc123",
  sucursal_id: "suc-1",
  clientes: {
    id: "cliente-1",
    nombre: "Ana Gomez",
    email: null,
    telefono: "+5491112345678",
  },
}

// El cron corre cada hora; sólo debe procesar las orgs donde son las 10 LOCALES.
// Buenos Aires es UTC-3 todo el año -> 13:00 UTC = 10:00 local.
// Costa Rica es UTC-6 todo el año  -> 16:00 UTC = 10:00 local.
const UTC_10_AR = "2026-07-29T13:00:00.000Z"
const UTC_10_CR = "2026-07-29T16:00:00.000Z"
const UTC_10_ZULU = "2026-07-29T10:00:00.000Z" // 07:00 en AR, 04:00 en CR

/** Un log de recordatorio previo de la orden de prueba. */
function log(created_at: string, estado = "ENVIADO", orden_id = "orden-1") {
  return { id: `log-${created_at}-${estado}`, orden_id, estado, created_at }
}

function mockTables(orgs: unknown[], ordenes: unknown[], logs: unknown[] = []) {
  const orgChain = createChainMock(orgs)
  const ordenesChain = createChainMock(ordenes)
  const countChain = createChainMock(logs)

  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    if (table === "organizations") return orgChain as any
    if (table === "ordenes_servicio") return ordenesChain as any
    if (table === "notification_logs") return countChain as any
    return createChainMock(null) as any
  })

  return { orgChain, ordenesChain, countChain }
}

describe("GET /api/cron/recordatorios", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(queueNotification).mockReset()
    vi.mocked(queueNotification).mockResolvedValue(SALIO as any)
    vi.useFakeTimers()
    // Por defecto, las 10 de la mañana en Buenos Aires.
    vi.setSystemTime(new Date(UTC_10_AR))
  })

  afterEach(() => vi.useRealTimers())

  it("encola RECORDATORIO_RETIRO via queueNotification para orden elegible", async () => {
    const orgChain = createChainMock([mockOrg])
    const ordenesChain = createChainMock([mockOrden])
    const countChain = createChainMock([])

    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "organizations") return orgChain as any
      if (table === "ordenes_servicio") return ordenesChain as any
      if (table === "notification_logs") return countChain as any
      return createChainMock(null) as any
    })

    const res = await GET(new Request("http://localhost/api/cron/recordatorios"))
    expect(res.status).toBe(200)

    const calls = vi.mocked(queueNotification).mock.calls
    expect(calls.length).toBeGreaterThan(0)
    expect(calls[0][0].tipo).toBe("RECORDATORIO_RETIRO")
    expect(calls[0][0].context.orden?.publicToken).toBeTruthy()
    // El recordatorio debe salir del número de la sucursal de la orden, no del central.
    expect(calls[0][0].sucursalId).toBe("suc-1")
  })

  it("no encola si la org no tiene ningun canal habilitado", async () => {
    const orgSinCanales = { ...mockOrg, notificaciones_email: false, notificaciones_whatsapp: false }
    const orgChain = createChainMock([orgSinCanales])

    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "organizations") return orgChain as any
      return createChainMock(null) as any
    })

    const res = await GET(new Request("http://localhost/api/cron/recordatorios"))
    expect(res.status).toBe(200)
    expect(vi.mocked(queueNotification).mock.calls.length).toBe(0)
  })

  it("no encola si el cliente no tiene email ni telefono", async () => {
    const ordenSinContacto = {
      ...mockOrden,
      clientes: { id: "c2", nombre: "Sin Contacto", email: null, telefono: null },
    }
    const orgChain = createChainMock([mockOrg])
    const ordenesChain = createChainMock([ordenSinContacto])
    const countChain = createChainMock([])

    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "organizations") return orgChain as any
      if (table === "ordenes_servicio") return ordenesChain as any
      if (table === "notification_logs") return countChain as any
      return createChainMock(null) as any
    })

    const res = await GET(new Request("http://localhost/api/cron/recordatorios"))
    expect(res.status).toBe(200)
    expect(vi.mocked(queueNotification).mock.calls.length).toBe(0)
  })

  it("no encola si ya se envio recordatorio hoy", async () => {
    const orgChain = createChainMock([mockOrg])
    const ordenesChain = createChainMock([mockOrden])
    const countChain = createChainMock([log("2026-07-29T13:00:10.000Z")])

    vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
      if (table === "organizations") return orgChain as any
      if (table === "ordenes_servicio") return ordenesChain as any
      if (table === "notification_logs") return countChain as any
      return createChainMock(null) as any
    })

    const res = await GET(new Request("http://localhost/api/cron/recordatorios"))
    expect(res.status).toBe(200)
    expect(vi.mocked(queueNotification).mock.calls.length).toBe(0)
  })

  it("no le recuerda el retiro a la orden de práctica", async () => {
    const { ordenesChain } = mockTables([mockOrg], [mockOrden])
    await GET(new Request("http://localhost/api/cron/recordatorios"))
    expect(ordenesChain.eq).toHaveBeenCalledWith("es_practica", false)
  })

  describe("hora de envío según la zona horaria de la org", () => {
    it("envía a las 10:00 locales de una org de Argentina", async () => {
      vi.setSystemTime(new Date(UTC_10_AR))
      mockTables([mockOrg], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios"))

      expect(vi.mocked(queueNotification).mock.calls.length).toBe(1)
    })

    it("NO envía a las 10:00 UTC a una org de Argentina (serían las 07:00 locales)", async () => {
      vi.setSystemTime(new Date(UTC_10_ZULU))
      mockTables([mockOrg], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios"))

      expect(vi.mocked(queueNotification).mock.calls.length).toBe(0)
    })

    it("envía a las 10:00 locales de una org de Costa Rica", async () => {
      vi.setSystemTime(new Date(UTC_10_CR))
      mockTables([mockOrgCostaRica], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios"))

      const calls = vi.mocked(queueNotification).mock.calls
      expect(calls.length).toBe(1)
      expect(calls[0][0].organizationId).toBe("org-cr")
    })

    // Este es el bug reportado: el cron corría a las 10:00 UTC para todos,
    // que en UTC-6 (Costa Rica, Guatemala, Nicaragua) son las 04:00 de la madrugada.
    it("NO envía a las 10:00 UTC a una org de Costa Rica (serían las 04:00 de la madrugada)", async () => {
      vi.setSystemTime(new Date(UTC_10_ZULU))
      mockTables([mockOrgCostaRica], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios"))

      expect(vi.mocked(queueNotification).mock.calls.length).toBe(0)
    })

    it("en una misma corrida procesa sólo las orgs que ya están en horario", async () => {
      // 13:00 UTC: 10:00 en Argentina, 07:00 en Costa Rica.
      vi.setSystemTime(new Date(UTC_10_AR))
      mockTables([mockOrg, mockOrgCostaRica], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios"))

      const calls = vi.mocked(queueNotification).mock.calls
      expect(calls.length).toBe(1)
      expect(calls[0][0].organizationId).toBe("org-1")
    })

    // Auditoría 2026-12-09 §3.31: toda Argentina cae a las 10 y no entra en una
    // corrida; lo que faltó lo retoma la de la hora siguiente.
    it("una hora posterior retoma lo que no se llegó a enviar", async () => {
      vi.setSystemTime(new Date(UTC_10_CR)) // 13:00 en Argentina
      mockTables([mockOrg], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios"))

      expect(vi.mocked(queueNotification).mock.calls.length).toBe(1)
    })

    it("de noche ya no retoma", async () => {
      vi.setSystemTime(new Date("2026-07-30T00:30:00.000Z")) // 21:30 en Argentina
      mockTables([mockOrg], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios"))

      expect(vi.mocked(queueNotification).mock.calls.length).toBe(0)
    })

    it("corta al agotar el presupuesto de tiempo y lo informa", async () => {
      mockTables([mockOrg], [mockOrden, { ...mockOrden, id: "orden-2" }, { ...mockOrden, id: "orden-3" }])
      vi.mocked(queueNotification).mockImplementation(async () => {
        vi.setSystemTime(Date.now() + 50_000) // el primer envío se comió la corrida
        return SALIO as any
      })

      const res = await GET(new Request("http://localhost/api/cron/recordatorios"))
      const body = await res.json()

      expect(vi.mocked(queueNotification).mock.calls.length).toBe(1)
      expect(body.cortadoPorTiempo).toBe(true)
    })

    it("trata la org sin zona_horaria como Argentina", async () => {
      vi.setSystemTime(new Date(UTC_10_AR))
      mockTables([{ ...mockOrg, zona_horaria: null }], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios"))

      expect(vi.mocked(queueNotification).mock.calls.length).toBe(1)
    })

    it("con ?force=1 ignora el filtro horario (corrida manual del superadmin)", async () => {
      vi.setSystemTime(new Date(UTC_10_ZULU))
      mockTables([mockOrgCostaRica], [mockOrden])

      await GET(new Request("http://localhost/api/cron/recordatorios?force=1"))

      expect(vi.mocked(queueNotification).mock.calls.length).toBe(1)
    })

    // Una zona_horaria corrupta hacía que Intl tirara RangeError y el catch
    // externo devolviera 500, cancelando la corrida para TODAS las orgs.
    it("una org con zona_horaria inválida no frena a las demás", async () => {
      vi.setSystemTime(new Date(UTC_10_CR))
      mockTables([{ ...mockOrg, id: "org-roto", zona_horaria: "Marte/Olympus" }, mockOrgCostaRica], [mockOrden])

      const res = await GET(new Request("http://localhost/api/cron/recordatorios"))

      expect(res.status).toBe(200)
      // La org rota cae al default (Argentina, 13:00 allá): sale igual que la
      // de Costa Rica, en vez de abortar la corrida.
      const calls = vi.mocked(queueNotification).mock.calls
      expect(calls.map((c) => c[0].organizationId)).toEqual(["org-roto", "org-cr"])
    })

    it("deduplica por el día LOCAL de la org, no por medianoche UTC", async () => {
      vi.setSystemTime(new Date(UTC_10_CR))
      // 05:00 UTC del 29/07 = 23:00 del 28/07 en Costa Rica (UTC-6): es de AYER
      // allá, aunque en UTC ya sea "hoy". Con ese solo log (falló) hoy se reintenta.
      mockTables([mockOrgCostaRica], [mockOrden], [log("2026-07-29T05:00:00.000Z", "FALLIDO")])
      await GET(new Request("http://localhost/api/cron/recordatorios"))
      expect(vi.mocked(queueNotification).mock.calls.length).toBe(1)

      // 07:00 UTC del 29/07 = 01:00 del 29/07 allá: ya es de hoy, no se repite.
      vi.mocked(queueNotification).mockClear()
      mockTables([mockOrgCostaRica], [mockOrden], [log("2026-07-29T07:00:00.000Z", "FALLIDO")])
      await GET(new Request("http://localhost/api/cron/recordatorios"))
      expect(vi.mocked(queueNotification).mock.calls.length).toBe(0)
    })
  })

  // Auditoría 2026-12-09 §3.27: el recordatorio salía todos los días sin tope.
  describe("tope y espaciado por orden", () => {
    const correr = async (logs: unknown[]) => {
      mockTables([mockOrg], [mockOrden], logs)
      const res = await GET(new Request("http://localhost/api/cron/recordatorios"))
      return { body: await res.json(), llamadas: vi.mocked(queueNotification).mock.calls.length }
    }

    // "Hoy" es 2026-07-29 en Buenos Aires.
    it("al día siguiente del primero no repite", async () => {
      expect((await correr([log("2026-07-28T13:00:00.000Z")])).llamadas).toBe(0)
    })

    it("manda el segundo a los 7 días del primero", async () => {
      expect((await correr([log("2026-07-23T13:00:00.000Z")])).llamadas).toBe(0)
      expect((await correr([log("2026-07-22T13:00:00.000Z")])).llamadas).toBe(1)
    })

    it("manda el tercero a los 15 días del primero", async () => {
      const segundo = log("2026-07-21T13:00:00.000Z")
      expect((await correr([log("2026-07-15T13:00:00.000Z"), segundo])).llamadas).toBe(0)
      vi.mocked(queueNotification).mockClear()
      expect((await correr([log("2026-07-14T13:00:00.000Z"), segundo])).llamadas).toBe(1)
    })

    it("después del tercero no manda nunca más", async () => {
      const { llamadas } = await correr([
        log("2026-05-01T13:00:00.000Z"),
        log("2026-05-08T13:00:00.000Z"),
        log("2026-05-16T13:00:00.000Z"),
      ])
      expect(llamadas).toBe(0)
    })

    it("email y WhatsApp del mismo día cuentan como un solo recordatorio", async () => {
      const { llamadas } = await correr([
        log("2026-07-01T13:00:00.000Z", "ENVIADO"),
        log("2026-07-01T13:00:01.000Z", "ENVIADO"),
        log("2026-07-08T13:00:00.000Z", "ENVIADO"),
        log("2026-07-08T13:00:01.000Z", "ENVIADO"),
      ])
      // Dos recordatorios hechos; el tercero toca a los 15 días del primero (16/07).
      expect(llamadas).toBe(1)
    })

    it("un intento fallido no gasta un recordatorio: se reintenta al día siguiente", async () => {
      expect((await correr([log("2026-07-28T13:00:00.000Z", "FALLIDO")])).llamadas).toBe(1)
    })

    it("pero un destino que falla siempre deja de reintentarse", async () => {
      const fallidos = [22, 23, 24, 25, 26, 27].map((d) => log(`2026-07-${d}T13:00:00.000Z`, "FALLIDO"))
      expect((await correr(fallidos)).llamadas).toBe(0)
    })

    it("lo que no salió por ningún canal no se informa como enviado", async () => {
      vi.mocked(queueNotification).mockResolvedValue({ email: null, whatsapp: "FALLIDO" } as any)
      const { body } = await correr([])
      expect(body.enviados).toBe(0)
      expect(body.sinEnvio).toBe(1)
    })
  })
})

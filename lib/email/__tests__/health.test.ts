import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { supabaseAdmin } from '@/lib/supabase'

vi.mock('@/lib/email', () => ({ sendEmail: vi.fn().mockResolvedValue({ id: 'm1' }) }))

import { sendEmail } from '@/lib/email'
import { runEmailHealthCheck } from '../health'

const AHORA = new Date('2026-12-23T15:00:00.000Z')

function mockTablas(opts: { enviados: number; fallidos: number; previo?: Record<string, unknown> | null; error?: string }) {
  const upserts: Record<string, unknown>[] = []
  vi.mocked(supabaseAdmin.from).mockImplementation((tabla: string) => {
    let estado = ''
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn((col: string, val: string) => {
        if (col === 'estado') estado = val
        return chain
      }),
      gte: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => ({
        data: tabla === 'platform_health_state' ? (opts.previo ?? null) : { error_message: opts.error ?? 'API key is <invalid>' },
        error: null,
      })),
      upsert: vi.fn(async (fila: Record<string, unknown>) => {
        upserts.push(fila)
        return { data: null, error: null }
      }),
      then: (ok: any, mal: any) =>
        Promise.resolve({ count: estado === 'ENVIADO' ? opts.enviados : opts.fallidos, error: null }).then(ok, mal),
    }
    return chain
  })
  return upserts
}

describe('runEmailHealthCheck', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('SUPERADMIN_EMAIL', 'super@stapp.test')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('avisa cuando en 24 horas fallaron todos los correos a clientes', async () => {
    const upserts = mockTablas({ enviados: 0, fallidos: 12 })

    const res = await runEmailHealthCheck(AHORA)

    expect(res).toEqual({ estado: 'down', fallidos: 12, alertaSuperadmin: true })
    expect(vi.mocked(sendEmail).mock.calls[0][0].html).toContain('API key is &lt;invalid>')
    expect(upserts[0]).toMatchObject({ service: 'email_clientes', state: 'down', last_alert_at: AHORA.toISOString() })
  })

  it('no repite la alerta dentro de las 24 horas', async () => {
    const previa = '2026-12-23T10:00:00.000Z'
    const upserts = mockTablas({ enviados: 0, fallidos: 12, previo: { state: 'down', changed_at: previa, last_alert_at: previa } })

    const res = await runEmailHealthCheck(AHORA)

    expect(res.alertaSuperadmin).toBe(false)
    expect(sendEmail).not.toHaveBeenCalled()
    expect(upserts[0]).toMatchObject({ changed_at: previa, last_alert_at: previa })
  })

  it('un solo envío bueno alcanza para darlo por sano y avisa la recuperación', async () => {
    mockTablas({ enviados: 1, fallidos: 5, previo: { state: 'down', changed_at: 'x', last_alert_at: null } })

    const res = await runEmailHealthCheck(AHORA)

    expect(res.estado).toBe('up')
    expect(vi.mocked(sendEmail).mock.calls[0][0].subject).toContain('[OK]')
  })

  it('con pocos intentos no saca conclusiones ni pisa el estado', async () => {
    const upserts = mockTablas({ enviados: 0, fallidos: 2 })

    expect((await runEmailHealthCheck(AHORA)).estado).toBe('sin_datos')
    expect(sendEmail).not.toHaveBeenCalled()
    expect(upserts).toHaveLength(0)
  })
})

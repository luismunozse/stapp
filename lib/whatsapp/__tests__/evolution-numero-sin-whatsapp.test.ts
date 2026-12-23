import { describe, it, expect, vi, afterEach } from 'vitest'
import { sendText } from '../providers/evolution'

const CREDS = { baseUrl: 'https://evo.test', apiKey: 'k', instanceName: 'i1' }

function responder(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })))
}

describe('sendText: errores de Evolution', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('explica que el número no tiene WhatsApp en vez de "Bad Request"', async () => {
    responder(400, {
      status: 400,
      error: 'Bad Request',
      response: { message: [{ exists: false, jid: '5493525000000@s.whatsapp.net', number: '5493525000000' }] },
    })

    const res = await sendText(CREDS, '3525000000', 'hola', 'AR')

    expect(res.success).toBe(false)
    expect(res.numeroSinWhatsapp).toBe(true)
    expect(res.error).toContain('no tiene WhatsApp')
  })

  // Con el socket muerto también contesta 400: ese sí es síntoma de sesión caída.
  it('una sesión caída conserva su detalle y no se confunde con un número sin WhatsApp', async () => {
    responder(400, {
      status: 400,
      error: 'Bad Request',
      response: { message: ['Error: Connection Closed'] },
    })

    const res = await sendText(CREDS, '3525000000', 'hola', 'AR')

    expect(res).toEqual({ success: false, error: 'Error: Connection Closed' })
  })

  it('sin detalle devuelve el error genérico', async () => {
    responder(500, { status: 500, error: 'Internal Server Error' })
    const res = await sendText(CREDS, '3525000000', 'hola', 'AR')
    expect(res).toEqual({ success: false, error: 'Internal Server Error' })
  })
})

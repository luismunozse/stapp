import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const { afterMock } = vi.hoisted(() => ({ afterMock: vi.fn() }))
vi.mock('next/server', () => ({ after: afterMock }))

import { despuesDeResponder } from '@/lib/despues-de-responder'

describe('despuesDeResponder', () => {
  beforeEach(() => {
    afterMock.mockReset()
  })

  it('le pasa la promesa a after() para que la función espere el envío', () => {
    const tarea = Promise.resolve('ok')
    despuesDeResponder(tarea)
    expect(afterMock).toHaveBeenCalledWith(tarea)
  })

  it('fuera de un request (after tira) no rompe a quien llama', () => {
    afterMock.mockImplementation(() => {
      throw new Error('`after` was called outside a request scope')
    })
    expect(() => despuesDeResponder(Promise.resolve())).not.toThrow()
  })
})

// Auditoría 2026-12-09 §2.17: los avisos al cliente salían sin await y Vercel
// podía cortarlos al responder. Cada disparo tiene que pasar por el helper.
describe('avisos al cliente disparados desde handlers', () => {
  const leer = (ruta: string) => readFileSync(join(process.cwd(), ruta), 'utf8')

  it.each([
    ['app/api/ordenes/[id]/route.ts', 2],
    ['app/api/ordenes/route.ts', 1],
    ['app/api/ordenes/[id]/entregar/route.ts', 1],
    ['app/api/public/ordenes/[token]/approve-budget/route.ts', 1],
    ['app/api/public/ordenes/[token]/reject-budget/route.ts', 1],
    ['lib/cotizacion-aprobar-orden.ts', 1],
    ['lib/garantias/notificar.ts', 1],
  ])('%s no deja queueNotification suelto', (ruta, esperados) => {
    const src = leer(ruta)
    const envueltos = src.match(/despuesDeResponder\(queueNotification\(/g) ?? []
    expect(envueltos).toHaveLength(esperados)
    // Lo que no está envuelto tiene que estar esperado.
    const sueltos = src.match(/^\s*queueNotification\(/gm) ?? []
    expect(sueltos).toHaveLength(0)
  })

  it('el mail de lead nuevo y el aviso de re-ingreso también esperan', () => {
    expect(leer('lib/chatbot/upsert-lead.ts')).toContain('despuesDeResponder(sendNewLeadNotification(')
    expect(leer('lib/garantias/reingreso.ts')).toContain('despuesDeResponder(notificarReingresoGarantia(')
  })
})

// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockAuthSuccess, createChainMock, createPostRequest, parseResponse } from "./helpers"
import { supabaseAdmin } from "@/lib/supabase"

/**
 * Migración 450, segunda parte: con "exigir caja abierta" prendido, ninguna ruta
 * que registra plata la registra sin una sesión ABIERTA en la sucursal que la va
 * a arquear. Cada caso arma lo mínimo para llegar al chequeo y verifica que corta
 * con 409 CAJA_CERRADA, que no llama al RPC y que miró la sucursal correcta; y
 * con caja abierta, que sigue.
 */

vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: vi.fn((fn: any) => fn) }))
vi.mock("@/lib/audit", () => ({ createAuditLogger: vi.fn(() => ({ create: vi.fn(), update: vi.fn() })) }))
vi.mock("@/lib/onboarding/practica", () => ({ rejectIfPractica: vi.fn().mockResolvedValue(null) }))
vi.mock("@/lib/ordenes/cuotas-cobro", () => ({ generarCuotasCobros: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/sucursal", async (orig) => ({
  ...((await orig()) as object),
  sucursalParaEscritura: vi.fn().mockResolvedValue("suc-propia"),
  sucursalParaLectura: vi.fn().mockResolvedValue({ verTodas: true, sucursalId: null }),
}))

import * as cobrosOrden from "@/app/api/ordenes/[id]/cobros/route"
import * as pagosRemito from "@/app/api/pagos/route"
import * as pagosVenta from "@/app/api/ventas/[id]/pagos/route"
import * as cuentaCorriente from "@/app/api/clientes/[id]/cuenta-corriente/route"
import * as pagosInformados from "@/app/api/ordenes/[id]/pagos-informados/[pagoId]/route"

const params = <T,>(p: T) => ({ params: Promise.resolve(p) })

/** Tablas de la ruta + la org con el interruptor y la tabla de sesiones. */
function montar(tablas: Record<string, unknown>, { exige = true, sesiones = [] as unknown[] } = {}) {
  const sesionesChain = createChainMock(sesiones)
  vi.mocked(supabaseAdmin.from).mockImplementation(((t: string) => {
    if (t === "organizations") return createChainMock({ id: "org-1", pos_exige_caja_abierta: exige })
    if (t === "sesiones_caja") return sesionesChain
    if (t in tablas) return createChainMock(tablas[t])
    return createChainMock(null)
  }) as any)
  return sesionesChain
}

const RPC_COBRO = { replayed: false, response: { cobros: [], orden: { totalCobrado: 100, estadoCobro: "COBRADO", descuento: 0 } } }

interface Caso {
  nombre: string
  rpc: string
  tablas: Record<string, unknown>
  sucursal: string
  llamar: () => Promise<Response>
}

const casos: Caso[] = [
  {
    nombre: "cobro de una orden",
    rpc: "registrar_cobros_orden_atomica",
    tablas: {
      ordenes_servicio: {
        id: "o1", costo_final: "1000", total_cobrado: "0", estado_cobro: "PENDIENTE", descuento_cobro: "0",
        cliente_id: "c1", organization_id: "org-1", estado: "EN_REPARACION", sucursal_id: "suc-orden",
      },
    },
    sucursal: "suc-orden",
    llamar: () =>
      cobrosOrden.POST(createPostRequest({ pagos: [{ monto: 100, metodo: "EFECTIVO" }] }, "http://localhost/api/ordenes/o1/cobros"), params({ id: "o1" })),
  },
  {
    nombre: "pago de un remito",
    rpc: "registrar_cobros_orden_atomica",
    tablas: {
      facturas: { id: "f1", orden_id: "o1", total: 1000, estado_pago: "PENDIENTE", ordenes_servicio: { organization_id: "org-1", sucursal_id: "suc-orden" } },
    },
    sucursal: "suc-orden",
    llamar: () =>
      pagosRemito.POST(createPostRequest({ facturaId: "f1", pagos: [{ monto: 100, metodo: "EFECTIVO" }] }, "http://localhost/api/pagos")),
  },
  {
    nombre: "cobro de una venta pendiente",
    rpc: "registrar_pagos_venta_atomica",
    tablas: {
      ventas: { id: "v1", organization_id: "org-1", estado: "PENDIENTE", cliente_id: "c1", total: 1000, monto_pagado: 0, sucursal_id: "suc-venta", devoluciones_venta: [] },
      pago_idempotency: null,
    },
    sucursal: "suc-venta",
    llamar: () =>
      pagosVenta.POST(createPostRequest({ pagos: [{ monto: 100, metodo: "EFECTIVO" }] }, "http://localhost/api/ventas/v1/pagos"), params({ id: "v1" })),
  },
  {
    nombre: "depósito a cuenta corriente",
    rpc: "depositar_cuenta_corriente",
    tablas: {},
    sucursal: "suc-propia",
    llamar: () =>
      cuentaCorriente.POST(createPostRequest({ monto: 100, metodoPago: "EFECTIVO" }, "http://localhost/api/clientes/c1/cuenta-corriente"), params({ id: "c1" })),
  },
  {
    nombre: "confirmar un pago informado",
    rpc: "registrar_cobros_orden_atomica",
    tablas: {
      ordenes_servicio: { id: "o1", codigo_orden: "CEL-1", numero_orden: 1, organization_id: "org-1", sucursal_id: "suc-orden" },
      pagos_informados: { id: "p1", metodo: "TRANSFERENCIA", monto: 100, estado: "PENDIENTE" },
    },
    sucursal: "suc-orden",
    llamar: () =>
      pagosInformados.POST(
        createPostRequest({ accion: "confirmar" }, "http://localhost/api/ordenes/o1/pagos-informados/p1"),
        params({ id: "o1", pagoId: "p1" })
      ),
  },
]

describe.each(casos)("exigir caja abierta — $nombre", (caso) => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthSuccess({ role: "ADMIN", sucursalId: null } as any)
    vi.mocked(supabaseAdmin.rpc).mockImplementation(((fn: string) =>
      Promise.resolve({ data: fn === "registrar_cobros_orden_atomica" ? RPC_COBRO : { success: true }, error: null })) as any)
  })

  it("sin caja abierta en la sucursal que la arquea: 409 CAJA_CERRADA y no registra nada", async () => {
    const sesiones = montar(caso.tablas)
    const { status, body } = await parseResponse(await caso.llamar())
    expect(status).toBe(409)
    expect(body.code).toBe("CAJA_CERRADA")
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls.map(([fn]) => fn)).not.toContain(caso.rpc)
    expect(sesiones.eq).toHaveBeenCalledWith("estado", "ABIERTA")
    expect(sesiones.eq).toHaveBeenCalledWith("sucursal_id", caso.sucursal)
  })

  it("con la caja abierta no la frena", async () => {
    montar(caso.tablas, { sesiones: [{ id: "ses-1" }] })
    await caso.llamar()
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls.map(([fn]) => fn)).toContain(caso.rpc)
  })

  it("con el interruptor apagado no consulta la caja", async () => {
    const sesiones = montar(caso.tablas, { exige: false })
    await caso.llamar()
    expect(sesiones.select).not.toHaveBeenCalled()
    expect(vi.mocked(supabaseAdmin.rpc).mock.calls.map(([fn]) => fn)).toContain(caso.rpc)
  })
})

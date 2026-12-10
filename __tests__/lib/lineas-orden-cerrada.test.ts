import { describe, it, expect } from "vitest"
import { bloqueoLineasOrdenCerrada } from "@/lib/ordenes/lineas-orden-cerrada"

describe("bloqueoLineasOrdenCerrada", () => {
  it("deja trabajar a cualquier rol mientras la orden está abierta", () => {
    for (const estado of ["RECIBIDO", "EN_REPARACION", "REPARADO"]) {
      expect(bloqueoLineasOrdenCerrada(estado, "TECNICO")).toBeNull()
    }
  })

  it("en una orden entregada o cancelada solo pasa el administrador", async () => {
    for (const estado of ["ENTREGADO", "ENTREGADO_SIN_COBRO", "ENTREGADO_SIN_REPARACION", "CANCELADO"]) {
      expect(bloqueoLineasOrdenCerrada(estado, "ADMIN")).toBeNull()
      for (const role of ["TECNICO", "VENDEDOR"]) {
        const res = bloqueoLineasOrdenCerrada(estado, role)
        expect(res?.status).toBe(403)
        expect((await res!.json()).error).toMatch(/solo un administrador/)
      }
    }
  })
})

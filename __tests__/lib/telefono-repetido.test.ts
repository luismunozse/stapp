import { describe, it, expect } from "vitest"
import {
  esAvisoTelefonoRepetido,
  mensajeTelefonoRepetido,
  nombrarClientes,
} from "@/lib/clientes/telefono-repetido"

describe("aviso de teléfono repetido", () => {
  it("nombra hasta dos clientes y cuenta el resto", () => {
    expect(nombrarClientes(["Juan"])).toBe("Juan")
    expect(nombrarClientes(["Juan", "Ana"])).toBe("Juan y Ana")
    expect(nombrarClientes(["Juan", "Ana", "Luis"])).toBe("Juan, Ana y 1 más")
    expect(nombrarClientes(["Juan", "Ana", "Luis", "Eva"])).toBe("Juan, Ana y 2 más")
  })

  it("la cola sin conexión reconoce el mensaje del servidor, con o sin nombres", () => {
    expect(esAvisoTelefonoRepetido(mensajeTelefonoRepetido("Juan"))).toBe(true)
    expect(esAvisoTelefonoRepetido(mensajeTelefonoRepetido(null))).toBe(true)
    expect(esAvisoTelefonoRepetido("La operación ya se está registrando.")).toBe(false)
    expect(esAvisoTelefonoRepetido(null)).toBe(false)
  })
})

import { describe, it, expect } from "vitest"
import {
  ayudaErrorArca,
  ayudaDeMensajes,
  describirErroresArca,
  completarAyudaGuardada,
  sistemaPuntoVentaNoCorresponde,
} from "@/lib/facturacion/arca/ayuda-errores"

/**
 * Caso real: un taller pasó de Responsable Inscripto a Monotributo y siguió
 * usando el punto de venta "RECE" de antes. ARCA rechazaba cada factura con
 * "10005: NO AUTORIZADO A EMITIR COMPROBANTES - EL PUNTO DE VENTA INFORMADO
 * DEBE ESTAR DADO DE ALTA Y SER DEL TIPO RECE" y el taller no sabía qué hacer.
 */
const MSG_10005 =
  "NO AUTORIZADO A EMITIR COMPROBANTES - EL PUNTO DE VENTA INFORMADO DEBE ESTAR DADO DE ALTA Y SER DEL TIPO RECE"

describe("ayudaErrorArca", () => {
  it("10005 como Monotributo: indica crear un punto de venta del sistema Monotributo", () => {
    const a = ayudaErrorArca({ code: 10005, msg: MSG_10005 }, "MONOTRIBUTO")
    expect(a).toContain("Factura Electronica - Monotributo - Web Service")
    expect(a).toContain("Monotributo")
    expect(a).toContain("no se puede modificar")
  })

  it("10005 como Responsable Inscripto: indica el sistema RECE", () => {
    expect(ayudaErrorArca({ code: 10005 }, "RESPONSABLE_INSCRIPTO")).toContain("RECE para aplicativo y Web Service")
  })

  it("reconoce por texto aunque el código cambie", () => {
    expect(ayudaErrorArca({ code: 99999, msg: MSG_10005 }, "MONOTRIBUTO")).toContain("punto de venta")
  })

  it("600: delegación", () => {
    expect(ayudaErrorArca({ code: 600, msg: "No aparecio CUIT en lista de relaciones" })).toContain("Administrador de Relaciones")
  })

  it("errores internos de ARCA: no es culpa de la configuración", () => {
    expect(ayudaErrorArca({ code: 501, msg: "Error interno de base de datos" })).toContain("problema de su lado")
  })

  it("un error desconocido no inventa ayuda", () => {
    expect(ayudaErrorArca({ code: 12345, msg: "algo raro" })).toBeNull()
  })
})

describe("describirErroresArca / ayudaDeMensajes", () => {
  it("conserva el texto original de ARCA y agrega la ayuda una sola vez", () => {
    const t = describirErroresArca(
      [
        { code: 10005, msg: MSG_10005 },
        { code: 10005, msg: MSG_10005 },
      ],
      "MONOTRIBUTO"
    )
    expect(t.startsWith(`10005: ${MSG_10005}`)).toBe(true)
    expect(t.match(/Administración de puntos de venta/g)).toHaveLength(1)
  })

  it("parsea mensajes ya armados como 'CODIGO: texto'", () => {
    expect(ayudaDeMensajes([`10005: ${MSG_10005}`], "MONOTRIBUTO")).toContain("Monotributo")
    expect(ayudaDeMensajes(["12345: nada conocido"])).toBeNull()
  })
})

describe("sistemaPuntoVentaNoCorresponde", () => {
  it("RECE usado como Monotributo: no corresponde", () => {
    expect(sistemaPuntoVentaNoCorresponde("CAE - RECE", "MONOTRIBUTO")).toBe(true)
  })
  it("Monotributo usado como Responsable Inscripto: no corresponde", () => {
    expect(sistemaPuntoVentaNoCorresponde("CAE - Monotributo", "RESPONSABLE_INSCRIPTO")).toBe(true)
  })
  it("si coincide o el texto no lo dice, no afirma nada", () => {
    expect(sistemaPuntoVentaNoCorresponde("CAE - Monotributo", "MONOTRIBUTO")).toBe(false)
    expect(sistemaPuntoVentaNoCorresponde("CAE", "MONOTRIBUTO")).toBe(false)
    expect(sistemaPuntoVentaNoCorresponde(undefined, "MONOTRIBUTO")).toBe(false)
  })
})

/**
 * Casos reales de producción: los dos llegan con el código genérico 10000, así
 * que se reconocen por el texto. El de domicilio fiscal se reintentó 18 veces
 * sobre 8 ventas porque el mensaje de ARCA no decía qué hacer.
 */
describe("rechazos 10000 (bloqueos de la cuenta en ARCA)", () => {
  const MSG_DOMICILIO =
    "NO AUTORIZADO A EMITIR COMPROBANTES - LA CUIT INFORMADA REGISTRA INCONVENIENTES CON EL DOMICILIO FISCAL"
  const MSG_NO_RI =
    "NO AUTORIZADO A EMITIR COMPROBANTES - LA CUIT INFORMADA NO CORRESPONDE A UN RESPONSABLE INSCRIPTO EN EL IMPUESTO IVA."

  it("domicilio fiscal: lo resuelve el titular en ARCA y reintentar no sirve", () => {
    const a = ayudaErrorArca({ code: 10000, msg: MSG_DOMICILIO }, "MONOTRIBUTO")
    expect(a).toContain("domicilio fiscal")
    expect(a).toContain("Sistema Registral")
    expect(a).toContain("volver a intentar no lo resuelve")
  })

  it("no es Responsable Inscripto: manda a corregir la condición fiscal configurada", () => {
    const a = ayudaErrorArca({ code: 10000, msg: MSG_NO_RI }, "RESPONSABLE_INSCRIPTO")
    expect(a).toContain("Configuración → Facturación")
    expect(a).toContain("Monotributo")
  })

  it("el código 10000 solo, sin texto conocido, no inventa una ayuda", () => {
    expect(ayudaErrorArca({ code: 10000, msg: "NO AUTORIZADO A EMITIR COMPROBANTES - OTRO MOTIVO" })).toBeNull()
  })

  it("se reconocen también en el formato 'CODIGO: texto' que se guarda", () => {
    expect(ayudaDeMensajes([`10000: ${MSG_DOMICILIO}`])).toContain("Sistema Registral")
  })

  describe("completarAyudaGuardada", () => {
    it("completa un rechazo guardado antes de que existiera la regla", () => {
      const guardado = `10000: ${MSG_DOMICILIO}`
      const completo = completarAyudaGuardada(guardado)
      expect(completo?.startsWith(guardado)).toBe(true)
      expect(completo).toContain("Sistema Registral")
    })

    it("no duplica la ayuda si el mensaje ya la trae", () => {
      const completo = completarAyudaGuardada(`10000: ${MSG_DOMICILIO}`)
      expect(completarAyudaGuardada(completo)).toBe(completo)
    })

    it("no duplica aunque la condición fiscal haya cambiado desde el rechazo", () => {
      const guardado = `10005: ${MSG_10005}; ${ayudaErrorArca({ code: 10005 }, "RESPONSABLE_INSCRIPTO")}`
      expect(completarAyudaGuardada(guardado, "MONOTRIBUTO")).toBe(guardado)
    })

    it("deja igual un mensaje que no reconoce, y null sigue siendo null", () => {
      expect(completarAyudaGuardada("ARCA rechazó el comprobante sin detallar el motivo")).toBe(
        "ARCA rechazó el comprobante sin detallar el motivo"
      )
      expect(completarAyudaGuardada(null)).toBeNull()
    })

    it("varios rechazos juntos: una ayuda por cada motivo", () => {
      const completo = completarAyudaGuardada(`10000: ${MSG_DOMICILIO}; 10000: ${MSG_NO_RI}`)
      expect(completo).toContain("Sistema Registral")
      expect(completo).toContain("Configuración → Facturación")
    })
  })
})

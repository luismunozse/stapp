import { describe, it, expect } from "vitest"
import { etiquetaIdentificadorCorta, textosEquipo } from "@/lib/textos-equipo"
import { resolveTerminologia } from "@/lib/terminologia"
import { tipoUnico } from "@/lib/tipo-unico"
import { configDeTipo, configTipoNuevo } from "@/lib/rubros/config-tipo"
import { RUBROS } from "@/lib/rubros"

const con = (t: Record<string, string>) => {
  const mapa = resolveTerminologia(t)
  return textosEquipo((k) => mapa[k])
}

describe("textosEquipo", () => {
  it("masculino", () => {
    const te = con({ equipo: "Vehículo", equipoPlural: "Vehículos" })
    expect([te.el, te.del, te.al, te.un, te.los]).toEqual(["el vehículo", "del vehículo", "al vehículo", "un vehículo", "los vehículos"])
    expect(te.g("otro", "otra")).toBe("otro")
  })
  it("femenino", () => {
    const te = con({ equipo: "Pieza", equipoPlural: "Piezas" })
    expect([te.el, te.del, te.al, te.un, te.los]).toEqual(["la pieza", "de la pieza", "a la pieza", "una pieza", "las piezas"])
    expect(te.g("otro", "otra")).toBe("otra")
  })
  it("respeta las siglas y cae en 'equipo' si no hay palabra propia", () => {
    expect(con({ equipo: "TV", equipoPlural: "TVs" }).del).toBe("del TV")
    expect(con({}).del).toBe("del equipo")
    expect(textosEquipo(() => "").Equipo).toBe("Equipo")
  })
})

describe("etiquetaIdentificadorCorta", () => {
  it.each([
    ["CELULAR", "Número de serie", "IMEI"],
    ["COMPUTADORA", "Número de serie", "S/N"],
    ["AUTO", "Patente", "Patente"],
    ["MOTO", "Número de cuadro / motor", "N° cuadro"],
    [null, "", "S/N"],
  ])("%s con serie %j → %s", (tipo, serie, esperado) => {
    expect(etiquetaIdentificadorCorta(tipo, serie)).toBe(esperado)
  })
})

describe("tipoUnico", () => {
  const t = (codigo: string) => ({ codigo })
  it("solo hay uno cuando hay uno", () => {
    expect(tipoUnico([t("AUTO")])).toEqual(t("AUTO"))
    expect(tipoUnico([t("AUTO"), t("TODOS")])).toEqual(t("AUTO"))
    expect(tipoUnico([t("AUTO"), t("MOTO")])).toBeNull()
    expect(tipoUnico([])).toBeNull()
    expect(tipoUnico(undefined)).toBeNull()
  })
})

describe("configuración de un tipo", () => {
  it("un tipo que ya no está en el negocio conserva la de su rubro", () => {
    expect(configDeTipo("AUTO", []).campos?.imei?.label).toBe("Patente")
  })
  it("un tipo desconocido nunca pide código de acceso", () => {
    expect(configDeTipo("CUATRICICLO", []).campos?.password?.visible).toBe(false)
  })
  it.each(RUBROS.filter((r) => r.id !== "electronica").map((r) => [r.id, r] as const))(
    "un tipo nuevo en %s pide los datos de su rubro y arranca sin fallas ni accesorios ajenos",
    (id, pack) => {
      const config = configTipoNuevo(id)
      expect(config.campos).toEqual(pack.tipos[0].config.campos)
      expect(config.campos?.password?.visible).not.toBe(true)
      expect([config.accesorios, config.problemasComunes, config.marcas]).toEqual([[], [], []])
    }
  )
  it("en electrónica nace como siempre", () => {
    expect(configTipoNuevo("electronica").problemasComunes).toContain("No conecta a red/WiFi")
  })
})

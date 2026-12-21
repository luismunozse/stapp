import { describe, it, expect } from "vitest"

import { ALICUOTA_DE_ID, ALICUOTA_ID, buildVoucher, condicionIvaReceptorId, datosFiscalesDesdeVoucher } from "@/lib/facturacion/arca/voucher"
import type { ArcaCredenciales, EmitirInput } from "@/lib/facturacion/types"

const round2 = (n: number) => Math.round(n * 100) / 100

const credsMonotributo: ArcaCredenciales = {
  organizationId: "org-1",
  cuit: "23944498389",
  certPem: "CERT",
  keyPem: "KEY",
  puntoVenta: 1,
  condicionFiscal: "MONOTRIBUTO",
  production: false,
}

const inputConsumidorFinal: EmitirInput = {
  ventaId: "venta-1",
  moneda: "PES",
  total: 1000,
  receptor: {
    razonSocial: "Consumidor Final",
    documentoTipo: "CONSUMIDOR FINAL",
    documentoNro: "0",
    condicionIva: "CF",
  },
  items: [{ cantidad: 2, descripcion: "Cambio de pantalla", importeUnitario: 500, alicuotaIva: 21 }],
}

describe("buildVoucher — Factura C (monotributo)", () => {
  it("no discrimina IVA: ImpNeto es el total y ImpIVA queda en cero", () => {
    const voucher = buildVoucher(credsMonotributo, inputConsumidorFinal, { cbteFch: "20260829" })

    expect(voucher.CbteTipo).toBe(11)
    expect(voucher.ImpTotal).toBe(1000)
    expect(voucher.ImpNeto).toBe(1000)
    expect(voucher.ImpIVA).toBe(0)
    expect(voucher.Iva).toBeUndefined()
  })

  it("ImpNeto es igual a ImpTotal aun con un total con decimales sucios", () => {
    const voucher = buildVoucher(credsMonotributo, { ...inputConsumidorFinal, total: 0.1 + 0.2 }, { cbteFch: "20260829" })

    expect(voucher.ImpTotal).toBe(0.3)
    expect(voucher.ImpNeto).toBe(voucher.ImpTotal)
  })
})

describe("buildVoucher — Factura B (responsable inscripto)", () => {
  const credsRI: ArcaCredenciales = { ...credsMonotributo, condicionFiscal: "RESPONSABLE_INSCRIPTO" }

  const inputB = (total: number, items: EmitirInput["items"], extra: Partial<EmitirInput> = {}): EmitirInput => ({
    ...inputConsumidorFinal,
    total,
    items,
    ...extra,
  })

  /**
   * Las líneas ya vienen con el IVA adentro (post-descuento, sumando el total
   * de la venta): el IVA se despeja del total, no se suma encima.
   */
  it("ImpTotal es el total de la venta y el IVA se despeja de él", () => {
    const voucher = buildVoucher(
      credsRI,
      inputB(1210, [{ cantidad: 2, descripcion: "Cambio de pantalla", importeUnitario: 605, importe: 1210, alicuotaIva: 21 }]),
      { cbteFch: "20260829" }
    )

    expect(voucher.CbteTipo).toBe(6)
    expect(voucher.ImpTotal).toBe(1210)
    expect(voucher.ImpNeto).toBe(1000)
    expect(voucher.ImpIVA).toBe(210)
    expect(voucher.Iva).toEqual([{ Id: 5, BaseImp: 1000, Importe: 210 }])
  })

  it("un total con descuento no se infla un 21%: 900 sigue siendo 900", () => {
    const voucher = buildVoucher(
      credsRI,
      inputB(900, [{ cantidad: 1, descripcion: "Repuesto", importeUnitario: 900, importe: 900, alicuotaIva: 21 }]),
      { cbteFch: "20260829" }
    )

    expect(voucher.ImpTotal).toBe(900)
    expect(voucher.ImpNeto).toBe(743.8) // 900 / 1.21 = 743,801...
    expect(voucher.ImpIVA).toBe(156.2)
    expect(voucher.Iva).toEqual([{ Id: 5, BaseImp: 743.8, Importe: 156.2 }])
  })

  it("agrupa las líneas por alícuota y el total sigue siendo el de la venta", () => {
    const voucher = buildVoucher(
      credsRI,
      inputB(1320.5, [
        { cantidad: 1, descripcion: "Repuesto", importeUnitario: 1210, importe: 1210, alicuotaIva: 21 },
        { cantidad: 1, descripcion: "Servicio", importeUnitario: 110.5, importe: 110.5, alicuotaIva: 10.5 },
      ]),
      { cbteFch: "20260829" }
    )

    expect(voucher.Iva).toEqual([
      { Id: 5, BaseImp: 1000, Importe: 210 },
      { Id: 4, BaseImp: 100, Importe: 10.5 },
    ])
    expect(voucher.ImpNeto).toBe(1100)
    expect(voucher.ImpIVA).toBe(220.5)
    expect(voucher.ImpTotal).toBe(1320.5)
  })

  it("input.total manda: nunca se recalcula por encima de lo cobrado", () => {
    const voucher = buildVoucher(
      credsRI,
      inputB(999, [{ cantidad: 1, descripcion: "Repuesto", importeUnitario: 1000, importe: 1000, alicuotaIva: 21 }]),
      { cbteFch: "20260829" }
    )

    expect(voucher.ImpTotal).toBe(999)
    expect(round2(Number(voucher.ImpNeto) + Number(voucher.ImpIVA))).toBe(999)
  })

  it("sin importe en la línea usa importeUnitario x cantidad", () => {
    const voucher = buildVoucher(
      credsRI,
      inputB(1210, [{ cantidad: 2, descripcion: "Cable", importeUnitario: 605, alicuotaIva: 21 }]),
      { cbteFch: "20260829" }
    )

    expect(voucher.ImpNeto).toBe(1000)
    expect(voucher.ImpIVA).toBe(210)
  })

  it("usa el neto y el IVA guardados en la venta cuando suman el total", () => {
    // 1.000,05 / 1,21 = 826,45 pero la venta guardó neto 826,44 + IVA 173,61
    const voucher = buildVoucher(
      credsRI,
      inputB(1000.05, [{ cantidad: 1, descripcion: "A", importeUnitario: 1000.05, importe: 1000.05, alicuotaIva: 21 }], {
        desgloseIva: [{ alicuota: 21, neto: 826.44, iva: 173.61 }],
      }),
      { cbteFch: "20260829" }
    )

    expect(voucher.ImpNeto).toBe(826.44)
    expect(voucher.ImpIVA).toBe(173.61)
    expect(voucher.ImpTotal).toBe(1000.05)
    expect(voucher.Iva).toEqual([{ Id: 5, BaseImp: 826.44, Importe: 173.61 }])
  })

  it("ignora un desglose guardado que no suma el total", () => {
    const voucher = buildVoucher(
      credsRI,
      inputB(1215, [{ cantidad: 1, descripcion: "A", importeUnitario: 1215, importe: 1215, alicuotaIva: 21 }], {
        desgloseIva: [{ alicuota: 21, neto: 1000, iva: 210 }],
      }),
      { cbteFch: "20260829" }
    )

    expect(voucher.ImpTotal).toBe(1215)
    expect(voucher.ImpNeto).toBe(1004.13)
    expect(voucher.ImpIVA).toBe(210.87)
  })

  it("una alícuota que ARCA no tiene mapeada tira un error claro en vez de mandar 21%", () => {
    expect(() =>
      buildVoucher(
        credsRI,
        inputB(1150, [{ cantidad: 1, descripcion: "A", importeUnitario: 1150, importe: 1150, alicuotaIva: 15 }]),
        { cbteFch: "20260829" }
      )
    ).toThrow("Alícuota de IVA no soportada por ARCA: 15%")
  })

  it("lo mismo cuando la alícuota viene en el desglose guardado", () => {
    expect(() =>
      buildVoucher(
        credsRI,
        inputB(1150, [{ cantidad: 1, descripcion: "A", importeUnitario: 1150, importe: 1150, alicuotaIva: 15 }], {
          desgloseIva: [{ alicuota: 15, neto: 1000, iva: 150 }],
        }),
        { cbteFch: "20260829" }
      )
    ).toThrow("Alícuota de IVA no soportada por ARCA: 15%")
  })

  it("alícuota 0 (exento) no suma IVA", () => {
    const voucher = buildVoucher(
      credsRI,
      inputB(500, [{ cantidad: 1, descripcion: "Libro", importeUnitario: 500, importe: 500, alicuotaIva: 0 }]),
      { cbteFch: "20260829" }
    )

    expect(voucher.ImpTotal).toBe(500)
    expect(voucher.ImpNeto).toBe(500)
    expect(voucher.ImpIVA).toBe(0)
    expect(voucher.Iva).toEqual([{ Id: 3, BaseImp: 500, Importe: 0 }])
  })

  describe("varias alícuotas", () => {
    const lineas: EmitirInput["items"] = [
      { cantidad: 1, descripcion: "Funda", importeUnitario: 121, importe: 121, alicuotaIva: 21 },
      { cantidad: 1, descripcion: "Celular", importeUnitario: 110.5, importe: 110.5, alicuotaIva: 10.5 },
    ]

    it("un desglose de dos tasas que cierra va tal cual: un Iva por alícuota", () => {
      const voucher = buildVoucher(
        credsRI,
        inputB(231.5, lineas, {
          desgloseIva: [
            { alicuota: 21, neto: 100, iva: 21 },
            { alicuota: 10.5, neto: 100, iva: 10.5 },
          ],
        }),
        { cbteFch: "20260829" }
      )

      expect(voucher.Iva).toEqual([
        { Id: 5, BaseImp: 100, Importe: 21 },
        { Id: 4, BaseImp: 100, Importe: 10.5 },
      ])
      expect(voucher.ImpNeto).toBe(200)
      expect(voucher.ImpIVA).toBe(31.5)
      expect(voucher.ImpTotal).toBe(231.5)
    })

    it("un desglose que no cierra (redondeo) se despeja por líneas y la diferencia va al grupo mayor", () => {
      const voucher = buildVoucher(
        credsRI,
        inputB(
          232,
          [
            { cantidad: 1, descripcion: "Funda", importeUnitario: 121, importe: 121, alicuotaIva: 21 },
            { cantidad: 1, descripcion: "Celular", importeUnitario: 111, importe: 111, alicuotaIva: 10.5 },
          ],
          {
            desgloseIva: [
              { alicuota: 21, neto: 100, iva: 21 },
              { alicuota: 10.5, neto: 100, iva: 10.5 },
            ],
          }
        ),
        { cbteFch: "20260829" }
      )

      // 121 / 1,21 = 100 + 21; 111 / 1,105 = 100,45 + 10,55
      expect(voucher.Iva).toEqual([
        { Id: 5, BaseImp: 100, Importe: 21 },
        { Id: 4, BaseImp: 100.45, Importe: 10.55 },
      ])
      expect(voucher.ImpTotal).toBe(232)
      expect(round2(Number(voucher.ImpNeto) + Number(voucher.ImpIVA))).toBe(232)
    })

    it("Factura C con líneas de varias tasas: sin Iva e ImpIVA 0", () => {
      const voucher = buildVoucher(
        credsMonotributo,
        inputB(231.5, lineas, {
          desgloseIva: [
            { alicuota: 21, neto: 100, iva: 21 },
            { alicuota: 10.5, neto: 100, iva: 10.5 },
          ],
        }),
        { cbteFch: "20260829" }
      )

      expect(voucher.Iva).toBeUndefined()
      expect(voucher.ImpIVA).toBe(0)
      expect(voucher.ImpNeto).toBe(231.5)
    })

    it("una tasa con base 0 no entra en Iva (por líneas)", () => {
      const voucher = buildVoucher(
        credsRI,
        inputB(121, [
          { cantidad: 1, descripcion: "Funda", importeUnitario: 121, importe: 121, alicuotaIva: 21 },
          { cantidad: 1, descripcion: "Regalo", importeUnitario: 0, importe: 0, alicuotaIva: 10.5 },
        ]),
        { cbteFch: "20260829" }
      )

      expect(voucher.Iva).toEqual([{ Id: 5, BaseImp: 100, Importe: 21 }])
    })

    it("una tasa con base 0 no entra en Iva (desglose guardado)", () => {
      const voucher = buildVoucher(
        credsRI,
        inputB(121, lineas, {
          desgloseIva: [
            { alicuota: 21, neto: 100, iva: 21 },
            { alicuota: 10.5, neto: 0, iva: 0 },
          ],
        }),
        { cbteFch: "20260829" }
      )

      expect(voucher.Iva).toEqual([{ Id: 5, BaseImp: 100, Importe: 21 }])
    })

    it("una venta toda en 0 conserva un único grupo en 0", () => {
      const voucher = buildVoucher(
        credsRI,
        inputB(0, [
          { cantidad: 1, descripcion: "A", importeUnitario: 0, importe: 0, alicuotaIva: 21 },
          { cantidad: 1, descripcion: "B", importeUnitario: 0, importe: 0, alicuotaIva: 10.5 },
        ]),
        { cbteFch: "20260829" }
      )

      expect(voucher.Iva).toEqual([{ Id: 5, BaseImp: 0, Importe: 0 }])
    })
  })
})

describe("buildVoucher — receptor", () => {
  const conReceptor = (receptor: EmitirInput["receptor"]): EmitirInput => ({
    ...inputConsumidorFinal,
    receptor,
  })

  it("mapea consumidor final a DocTipo 99 / DocNro 0 / condición 5", () => {
    const voucher = buildVoucher(
      credsMonotributo,
      conReceptor({
        razonSocial: "Consumidor Final",
        documentoTipo: "CONSUMIDOR FINAL",
        documentoNro: "0",
        condicionIva: "CF",
      }),
      { cbteFch: "20260829" }
    )

    expect(voucher.DocTipo).toBe(99)
    expect(voucher.DocNro).toBe(0)
    expect(voucher.CondicionIVAReceptorId).toBe(5)
  })

  it("mapea un receptor con CUIT a DocTipo 80 y condición responsable inscripto", () => {
    const voucher = buildVoucher(
      credsMonotributo,
      conReceptor({
        razonSocial: "Taller SRL",
        documentoTipo: "CUIT",
        documentoNro: "30-71095505-7",
        condicionIva: "RI",
      }),
      { cbteFch: "20260829" }
    )

    expect(voucher.DocTipo).toBe(80)
    expect(voucher.DocNro).toBe(30710955057)
    expect(voucher.CondicionIVAReceptorId).toBe(1)
  })

  it("mapea DNI a DocTipo 96 y monotributo a condición 6", () => {
    const voucher = buildVoucher(
      credsMonotributo,
      conReceptor({
        razonSocial: "Juan Perez",
        documentoTipo: "DNI",
        documentoNro: "27.123.456",
        condicionIva: "MONOTRIBUTO",
      }),
      { cbteFch: "20260829" }
    )

    expect(voucher.DocTipo).toBe(96)
    expect(voucher.DocNro).toBe(27123456)
    expect(voucher.CondicionIVAReceptorId).toBe(6)
  })
})

describe("datosFiscalesDesdeVoucher", () => {
  const credsRI: ArcaCredenciales = { ...credsMonotributo, condicionFiscal: "RESPONSABLE_INSCRIPTO" }

  it("Factura C: copia exacto lo que se mandó a ARCA", () => {
    const voucher = buildVoucher(credsMonotributo, inputConsumidorFinal, { cbteFch: "20260829" })

    expect(datosFiscalesDesdeVoucher(voucher, "30710955057")).toEqual({
      fechaEmision: "2026-08-29",
      cuitEmisor: "30710955057",
      cbteTipo: 11,
      concepto: 1,
      moneda: "PES",
      cotizacion: 1,
      importeNeto: 1000,
      importeIva: 0,
      importeTotal: 1000,
      receptorDocTipoCod: 99,
      receptorDocNro: "0",
      ivaDesglose: null,
    })
  })

  it("Factura B: importes del voucher (neto + IVA = total) y receptor identificado", () => {
    const voucher = buildVoucher(
      credsRI,
      {
        ...inputConsumidorFinal,
        total: 1210,
        items: [{ cantidad: 1, descripcion: "Pantalla", importeUnitario: 1210, importe: 1210, alicuotaIva: 21 }],
        receptor: { razonSocial: "Taller SRL", documentoTipo: "CUIT", documentoNro: "30-71095505-7", condicionIva: "RI" },
      },
      { cbteFch: "20260101" }
    )

    const datos = datosFiscalesDesdeVoucher(voucher, "30710955057")

    expect(datos.cbteTipo).toBe(6)
    expect(datos.fechaEmision).toBe("2026-01-01")
    expect(datos.importeTotal).toBe(voucher.ImpTotal)
    expect(datos.importeNeto).toBe(voucher.ImpNeto)
    expect(datos.importeIva).toBe(voucher.ImpIVA)
    expect(round2(datos.importeNeto + datos.importeIva)).toBe(datos.importeTotal)
    expect(datos.receptorDocTipoCod).toBe(80)
    expect(datos.receptorDocNro).toBe("30710955057")
  })

  it("Factura B con dos alícuotas: ivaDesglose las trae en porcentaje", () => {
    const voucher = buildVoucher(
      credsRI,
      {
        ...inputConsumidorFinal,
        total: 231.5,
        items: [
          { cantidad: 1, descripcion: "Funda", importeUnitario: 121, importe: 121, alicuotaIva: 21 },
          { cantidad: 1, descripcion: "Celular", importeUnitario: 110.5, importe: 110.5, alicuotaIva: 10.5 },
        ],
      },
      { cbteFch: "20260101" }
    )

    expect(datosFiscalesDesdeVoucher(voucher, "30710955057").ivaDesglose).toEqual([
      { alicuota: 21, neto: 100, iva: 21 },
      { alicuota: 10.5, neto: 100, iva: 10.5 },
    ])
  })

  it("el CUIT emisor se normaliza a solo dígitos", () => {
    const voucher = buildVoucher(credsMonotributo, inputConsumidorFinal, { cbteFch: "20260829" })

    expect(datosFiscalesDesdeVoucher(voucher, "30-71095505-7").cuitEmisor).toBe("30710955057")
  })
})

describe("ALICUOTA_ID", () => {
  it("expone los Id de FEParamGetTiposIva por alicuota en porcentaje", () => {
    expect(ALICUOTA_ID).toEqual({ 0: 3, 10.5: 4, 21: 5, 27: 6, 5: 8, 2.5: 9 })
  })

  it("ALICUOTA_DE_ID es el inverso", () => {
    expect(ALICUOTA_DE_ID).toEqual({ 3: 0, 4: 10.5, 5: 21, 6: 27, 8: 5, 9: 2.5 })
  })
})

describe("condicionIvaReceptorId", () => {
  it("mapea cada condicion conocida a su codigo de FEParamGetCondicionIvaReceptor", () => {
    expect(condicionIvaReceptorId("CF")).toBe(5)
    expect(condicionIvaReceptorId("RI")).toBe(1)
    expect(condicionIvaReceptorId("EXENTO")).toBe(4)
    expect(condicionIvaReceptorId("MONOTRIBUTO")).toBe(6)
  })

  it("ignora mayusculas y espacios, igual que el armado de la factura", () => {
    expect(condicionIvaReceptorId("  consumidor final ")).toBe(5)
    expect(condicionIvaReceptorId("responsable inscripto")).toBe(1)
  })

  it("una condicion desconocida o ausente es undefined: quien llama decide, no se inventa un 5", () => {
    expect(condicionIvaReceptorId("XYZ")).toBeUndefined()
    expect(condicionIvaReceptorId("")).toBeUndefined()
    expect(condicionIvaReceptorId(null)).toBeUndefined()
    expect(condicionIvaReceptorId(undefined)).toBeUndefined()
  })
})

describe("buildVoucher — receptor desconocido (comportamiento que no cambia)", () => {
  it("un tipo de documento o una condicion que no reconoce caen a consumidor final", () => {
    const voucher = buildVoucher(
      credsMonotributo,
      { ...inputConsumidorFinal, receptor: { razonSocial: "X", documentoTipo: "PASAPORTE", documentoNro: "AB123", condicionIva: "???" } },
      { cbteFch: "20260829" }
    )

    expect(voucher.DocTipo).toBe(99)
    expect(voucher.CondicionIVAReceptorId).toBe(5)
  })
})

import { desgloseIvaDeVenta, tasaDeLinea } from "@/lib/ventas/iva-desglose"

import type { EmitirInput } from "./types"

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const aCentavos = (n: number) => Math.round(n * 100)
const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/**
 * Importe de una línea después de su propio descuento. items_venta guarda el
 * precio con el recargo del método ya aplicado; el descuento en monto es el
 * de toda la línea, el porcentual viaja como porcentaje.
 */
function importeLinea(it: any): number {
  const cantidad = it.cantidad == null ? 1 : Number(it.cantidad)
  const bruto = round2(cantidad * (Number(it.precio_unitario) || 0))
  const descuento =
    it.tipo_descuento === "PORCENTAJE"
      ? round2((bruto * (Number(it.porcentaje_descuento) || 0)) / 100)
      : round2(Number(it.descuento) || 0)
  return Math.max(bruto - Math.min(descuento, bruto), 0)
}

/**
 * Reparte `totalCentavos` entre las líneas en proporción a su peso, sin perder
 * ni inventar un centavo (método del mayor resto): cada línea recibe el piso de
 * su parte y los centavos que sobran van de a uno a las de mayor fracción
 * (empate: la última). Ninguna línea queda negativa. Así el descuento global,
 * el IVA aditivo y el redondeo de efectivo quedan metidos en las líneas y estas
 * suman exactamente el total de la venta.
 */
function repartir(totalCentavos: number, pesos: number[]): number[] {
  if (pesos.length === 0) return []
  const sumaPesos = pesos.reduce((a, b) => a + b, 0)
  if (sumaPesos <= 0) {
    // Nada que prorratear: todo a la última línea.
    return pesos.map((_, i) => (i === pesos.length - 1 ? totalCentavos : 0))
  }
  const partes = pesos.map((p) => (totalCentavos * p) / sumaPesos)
  const reparto = partes.map(Math.floor)
  let sobran = totalCentavos - reparto.reduce((a, b) => a + b, 0)
  const porFraccion = partes
    .map((parte, i) => ({ i, fraccion: parte - reparto[i], peso: pesos[i] }))
    .filter((x) => x.peso > 0)
    .sort((a, b) => b.fraccion - a.fraccion || b.i - a.i)
  for (let k = 0; sobran > 0; k = (k + 1) % porFraccion.length, sobran--) reparto[porFraccion[k].i] += 1
  return reparto
}

export function mapVentaToEmitirInput(venta: any, items: any[]): EmitirInput {
  const total = Number(venta.total) || 0
  const lista = items || []
  // Tasa de cada línea: la suya, si no la de la venta, si no 21% (régimen
  // EXENTO sin snapshot: el precio final de un emisor RI incluye IVA, y un
  // emisor realmente exento emite Factura C).
  const tasas = lista.map((it) => tasaDeLinea(it, venta))

  // En ADITIVO el precio guardado es neto: con tasas mezcladas cada línea pesa
  // su importe con su propio IVA, así el bruto de cada tasa cierra con su base
  // + IVA. Con una sola tasa el factor es común y se omite (mismo reparto que
  // antes, sin ruido de punto flotante).
  const mezclaTasas = new Set(tasas).size > 1
  const pesos = lista.map((it, i) => {
    const centavos = aCentavos(importeLinea(it))
    return venta.iva_regimen === "ADITIVO" && mezclaTasas ? centavos * (1 + tasas[i] / 100) : centavos
  })
  const importes = repartir(aCentavos(total), pesos).map((c) => c / 100)

  // El neto y el IVA por tasa que guardó la venta valen solo si hay IVA
  // discriminado y cierran con el total (con redondeo de efectivo ya no suman).
  // Un grupo al 0% con IVA no es un desglose válido: se despeja por líneas.
  const porTasa = desgloseIvaDeVenta(venta, lista)
  const desgloseIva = porTasa?.map((g) => ({ alicuota: g.tasa, neto: round2(g.neto), iva: round2(g.iva) }))
  const guardadoCierra =
    !!desgloseIva &&
    desgloseIva.every((g) => g.alicuota > 0 || aCentavos(g.iva) === 0) &&
    desgloseIva.reduce((acc, g) => acc + aCentavos(g.neto) + aCentavos(g.iva), 0) === aCentavos(total)

  return {
    ventaId: venta.id,
    moneda: "PES",
    total,
    receptor: {
      razonSocial: venta.cliente_nombre || "Consumidor Final",
      documentoTipo: "CONSUMIDOR FINAL",
      documentoNro: "0",
      condicionIva: "CF",
    },
    items: lista.map((it, i) => {
      const cantidad = it.cantidad == null ? 1 : Number(it.cantidad)
      return {
        cantidad,
        descripcion: it.descripcion || "Item",
        importeUnitario: cantidad > 0 ? round6(importes[i] / cantidad) : importes[i],
        importe: importes[i],
        alicuotaIva: tasas[i],
      }
    }),
    ...(guardadoCierra ? { desgloseIva } : {}),
  }
}

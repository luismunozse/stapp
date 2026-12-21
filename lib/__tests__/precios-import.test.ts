// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { mapRows, parseIvaTasa, parsePrice, parseStock, planStock } from '../precios-import'

describe('parsePrice (shares the import number parser)', () => {
  it.each([
    ['1.500', 1500],
    ['$1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1234,5', 1234.5],
    ['$ 1234', 1234],
    [1500.456, 1500.46],
  ])('%j -> %j', (input, expected) => {
    expect(parsePrice(input as string | number)).toBe(expected)
  })

  it.each([['1.5.0'], ['12abc34'], ['-5'], [-5], [''], [null]])('%j -> null', (input) => {
    expect(parsePrice(input as string | number | null)).toBeNull()
  })
})

describe('parseStock', () => {
  it.each([
    ['12', 12],
    [12, 12],
    ['1.500', 1500],
    [0, 0],
  ])('%j -> %j', (input, expected) => {
    expect(parseStock(input as string | number)).toBe(expected)
  })

  it.each([['2,5'], [2.5], ['-3'], [-3], ['abc'], [''], [null], [2_000_000]])('%j -> null', (input) => {
    expect(parseStock(input as string | number | null)).toBeNull()
  })
})

describe('mapRows with a stock column', () => {
  const rows = [
    ['Código', 'Nombre', 'Venta', 'Stock'],
    ['A1', 'Funda', '1500', '10'],
    ['A2', 'Cable', '', '4'],
    ['A3', 'Vidrio', '900', ''],
    ['A4', 'Cargador', '', ''],
    ['A5', 'Batería', '', '2,5'],
    [null, null, null, null],
  ]

  it('reads stock alone, price alone, or both', () => {
    const out = mapRows(rows, 0, { codigo: 0, nombre: 1, precioVenta: 2, stock: 3 })
    expect(out.find((r) => r.codigo === 'A1')).toMatchObject({ precioVenta: 1500, stock: 10, errors: [] })
    expect(out.find((r) => r.codigo === 'A2')).toMatchObject({ precioVenta: null, stock: 4, errors: [] })
    expect(out.find((r) => r.codigo === 'A3')).toMatchObject({ precioVenta: 900, stock: null, errors: [] })
  })

  it('flags a row with nothing to update and a fractional stock', () => {
    const out = mapRows(rows, 0, { codigo: 0, nombre: 1, precioVenta: 2, stock: 3 })
    expect(out.find((r) => r.codigo === 'A4')?.errors).toEqual(['sin precio ni stock'])
    const a5 = out.find((r) => r.codigo === 'A5')!
    expect(a5.errors).toHaveLength(1)
    expect(a5.errors[0]).toMatch(/stock inválido/)
    expect(out).toHaveLength(5)
  })

  it('says "sin stock" when only the stock column is mapped', () => {
    const out = mapRows(rows, 0, { codigo: 0, stock: 3 })
    expect(out.find((r) => r.codigo === 'A3')?.errors).toEqual(['sin stock'])
  })

  it('keeps "sin precio" when the stock column is not mapped', () => {
    const out = mapRows(rows, 0, { codigo: 0, precioVenta: 2 })
    expect(out.find((r) => r.codigo === 'A2')?.errors).toEqual(['sin precio'])
    expect(out.find((r) => r.codigo === 'A1')?.stock).toBeNull()
  })
})

describe('planStock', () => {
  const item = { stock: 5 }

  it('adds in "sumar" mode and replaces in "reemplazar" mode', () => {
    expect(planStock(item, 10, 'sumar')).toEqual({ stockActual: 5, stockNuevo: 15, bloqueo: null })
    expect(planStock(item, 10, 'reemplazar')).toEqual({ stockActual: 5, stockNuevo: 10, bloqueo: null })
    expect(planStock(item, 0, 'reemplazar').stockNuevo).toBe(0)
  })

  it('reports no change when the stock stays the same', () => {
    expect(planStock(item, 0, 'sumar').stockNuevo).toBeNull()
    expect(planStock(item, 5, 'reemplazar').stockNuevo).toBeNull()
    expect(planStock(item, null, 'sumar').stockNuevo).toBeNull()
  })

  it('leaves alone products whose stock is made of something else', () => {
    expect(planStock({ stock: 3, trackea_series: true }, 10, 'sumar')).toMatchObject({ stockNuevo: null, bloqueo: expect.stringMatching(/serie/) })
    expect(planStock({ stock: 3, trackea_lotes: true }, 10, 'reemplazar').bloqueo).toMatch(/lotes/)
    expect(planStock({ stock: 0, es_kit: true, tipo_kit: 'VIRTUAL' }, 10, 'sumar').bloqueo).toMatch(/Kit virtual/)
    expect(planStock({ stock: 0, es_kit: true, tipo_kit: 'ENSAMBLADO' }, 10, 'sumar').stockNuevo).toBe(10)
  })

  it('does not block an empty cell, even for a product with series', () => {
    expect(planStock({ stock: 3, trackea_series: true }, null, 'sumar').bloqueo).toBeNull()
  })
})

describe('parseIvaTasa', () => {
  const AR = [0, 10.5, 21, 27]

  it.each([
    ['21', 21],
    ['10,5', 10.5],
    ['10.5', 10.5],
    ['10,5%', 10.5],
    [' 21 % ', 21],
    [10.5, 10.5],
    [0, 0],
    ['0', 0],
  ])('%j -> %j', (input, valor) => {
    expect(parseIvaTasa(input as string | number, AR)).toEqual({ ok: true, valor })
  })

  it.each([[''], ['  '], [null]])('empty %j -> null (leaves the rate alone)', (input) => {
    expect(parseIvaTasa(input as string | null, AR)).toEqual({ ok: true, valor: null })
  })

  it.each([['19'], [19], ['abc'], ['21,5'], ['-21']])('%j -> not admitted', (input) => {
    expect(parseIvaTasa(input as string | number, AR)).toEqual({ ok: false })
  })
})

describe('mapRows with an IVA column', () => {
  const rows = [
    ['Código', 'Venta', 'IVA'],
    ['A1', '1500', '10,5'],
    ['A2', '900', ''],
    ['A3', '', '21%'],
    ['A4', '800', '19'],
  ]
  const AR = [0, 10.5, 21, 27]

  it('reads the rate, treats empty as no change and flags a rate the country does not admit', () => {
    const out = mapRows(rows, 0, { codigo: 0, precioVenta: 1, ivaTasa: 2 }, AR)
    expect(out.find((r) => r.codigo === 'A1')).toMatchObject({ ivaTasa: 10.5, ivaInvalido: false, errors: [] })
    expect(out.find((r) => r.codigo === 'A2')).toMatchObject({ ivaTasa: null, ivaInvalido: false, errors: [] })
    // A row with only the rate is a valid update.
    expect(out.find((r) => r.codigo === 'A3')).toMatchObject({ ivaTasa: 21, precioVenta: null, errors: [] })
    const a4 = out.find((r) => r.codigo === 'A4')!
    expect(a4.ivaInvalido).toBe(true)
    expect(a4.errors).toEqual(['IVA no admitido: "19"'])
  })

  it('without the column mapped, the rate is never read', () => {
    const out = mapRows(rows, 0, { codigo: 0, precioVenta: 1 }, AR)
    expect(out.every((r) => r.ivaTasa === null && !r.ivaInvalido)).toBe(true)
  })
})

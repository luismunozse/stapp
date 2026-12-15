// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { mapRows, parsePrice, parseStock, planStock } from '../precios-import'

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

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PRINT_PREFERENCES, buildA4StatementPrintCss, buildReceiptPrintCss, getPrintPreferences, savePrintPreferences } from './printPreferences'
const originalLocalStorage = globalThis.localStorage
beforeEach(() => {
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  } })
})
afterEach(() => { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalLocalStorage }) })
describe('device print preferences', () => {
  it('uses a safe default and keeps settings separate by store on the same device', () => {
    expect(getPrintPreferences('store-a')).toEqual(DEFAULT_PRINT_PREFERENCES)
    savePrintPreferences('store-a', { paperWidth: '58mm', fontSize: 'large' })
    expect(getPrintPreferences('store-a')).toEqual({ paperWidth: '58mm', fontSize: 'large' })
    expect(getPrintPreferences('store-b')).toEqual(DEFAULT_PRINT_PREFERENCES)
  })
  it('falls back safely when stored preferences are malformed or contain unknown values', () => {
    localStorage.setItem('daftar-print-preferences-v1:broken', '{bad json')
    localStorage.setItem('daftar-print-preferences-v1:unknown', JSON.stringify({ paperWidth: 'letter', fontSize: 'huge' }))
    expect(getPrintPreferences('broken')).toEqual(DEFAULT_PRINT_PREFERENCES)
    expect(getPrintPreferences('unknown')).toEqual(DEFAULT_PRINT_PREFERENCES)
  })
  it('rejects a missing store identity instead of writing a shared preference', () => {
    expect(() => savePrintPreferences('', DEFAULT_PRINT_PREFERENCES)).toThrow('معرف المحل غير صالح')
  })
  it('builds printer-specific receipt page rules and font sizes', () => {
    expect(buildReceiptPrintCss({ paperWidth: '58mm', fontSize: 'large' })).toContain('@page { size: 58mm auto; margin: 2mm; }')
    expect(buildReceiptPrintCss({ paperWidth: '80mm', fontSize: 'normal' })).toContain('width: 74mm')
    expect(buildReceiptPrintCss({ paperWidth: 'a4', fontSize: 'small' })).toContain('@page { size: A4 portrait; margin: 12mm; }')
  })
  it('keeps account statements on readable A4 pages with repeated table headers', () => {
    const css = buildA4StatementPrintCss()
    expect(css).toContain('@page { size: A4 portrait; margin: 12mm; }')
    expect(css).toContain('display: table-header-group')
    expect(css).toContain('break-inside: avoid')
  })
})

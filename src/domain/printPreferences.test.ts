import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PRINT_PREFERENCES, buildA4StatementPrintCss, buildReceiptPrintCss, getPrintPreferences, savePrintPreferences, receiptFooter, defaultReceiptFooter, receiptContactLines, receiptLogo } from './printPreferences'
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

describe('customer receipt footer', () => {
  it('preserves the old defaults for each activity and permits an intentionally empty footer', () => {
    expect(receiptFooter(getPrintPreferences('shop'),defaultReceiptFooter('grocery'))).toBe('شكراً لتعاملكم معنا')
    expect(defaultReceiptFooter('restaurant')).toBe('شكراً لزيارتكم')
    expect(defaultReceiptFooter('pharmacy')).toBe('')
    savePrintPreferences('shop',{...DEFAULT_PRINT_PREFERENCES,receiptFooter:''})
    expect(receiptFooter(getPrintPreferences('shop'),'default')).toBe('')
  })
  it('persists a validated footer for one store without changing width, font or other stores', () => {
    savePrintPreferences('shop',{paperWidth:'58mm',fontSize:'large',receiptFooter:'  أهلاً بكم  '})
    expect(getPrintPreferences('shop')).toEqual({paperWidth:'58mm',fontSize:'large',receiptFooter:'أهلاً بكم'})
    expect(getPrintPreferences('other')).toEqual(DEFAULT_PRINT_PREFERENCES)
    expect(()=>savePrintPreferences('shop',{...DEFAULT_PRINT_PREFERENCES,receiptFooter:'x'.repeat(121)})).toThrow()
    expect(()=>savePrintPreferences('shop',{...DEFAULT_PRINT_PREFERENCES,receiptFooter:'line\nline'})).toThrow()
    expect(getPrintPreferences('shop').receiptFooter).toBe('أهلاً بكم')
    savePrintPreferences('shop',DEFAULT_PRINT_PREFERENCES)
    expect(getPrintPreferences('shop')).toEqual(DEFAULT_PRINT_PREFERENCES)
  })
  it('ignores malformed stored footer values rather than hiding the legacy default', () => {
    localStorage.setItem('daftar-print-preferences-v1:shop',JSON.stringify({...DEFAULT_PRINT_PREFERENCES,receiptFooter:42}))
    expect(receiptFooter(getPrintPreferences('shop'),'default')).toBe('default')
  })
})

describe('customer receipt contact details',()=>{
  it('preserves old receipts and saves optional contact fields separately by shop',()=>{
    expect(receiptContactLines(getPrintPreferences('a'))).toEqual([])
    savePrintPreferences('a',{...DEFAULT_PRINT_PREFERENCES,receiptPhone:' 777123456 ',receiptAddress:' صنعاء - شارع تجريبي '})
    expect(receiptContactLines(getPrintPreferences('a'))).toEqual(['هاتف: 777123456','العنوان: صنعاء - شارع تجريبي'])
    expect(receiptContactLines(getPrintPreferences('b'))).toEqual([])
    expect(()=>savePrintPreferences('a',{...DEFAULT_PRINT_PREFERENCES,receiptAddress:'x'.repeat(101)})).toThrow()
    expect(()=>savePrintPreferences('a',{...DEFAULT_PRINT_PREFERENCES,receiptPhone:'x\ny'})).toThrow()
    expect(getPrintPreferences('a').receiptPhone).toBe('777123456')
    savePrintPreferences('a',DEFAULT_PRINT_PREFERENCES)
    expect(receiptContactLines(getPrintPreferences('a'))).toEqual([])
  })
})

describe('optional receipt logo',()=>{
  it('keeps legacy defaults and accepts only bounded raster data URLs',()=>{
    const image='data:image/jpeg;base64,/9j/2Q=='
    expect(receiptLogo(DEFAULT_PRINT_PREFERENCES)).toBe('')
    savePrintPreferences('a',{...DEFAULT_PRINT_PREFERENCES,receiptLogo:image})
    expect(receiptLogo(getPrintPreferences('a'))).toBe(image)
    expect(receiptLogo(getPrintPreferences('b'))).toBe('')
    for(const value of ['https://example.com/logo.jpg','data:image/svg+xml,<svg/>','data:image/jpeg;base64,invalid','data:image/jpeg;base64,/9j/'+ 'A'.repeat(160000)]){
      expect(()=>savePrintPreferences('a',{...DEFAULT_PRINT_PREFERENCES,receiptLogo:value})).toThrow()
    }
    expect(receiptLogo(getPrintPreferences('a'))).toBe(image)
    savePrintPreferences('a',DEFAULT_PRINT_PREFERENCES)
    expect(receiptLogo(getPrintPreferences('a'))).toBe('')
  })
})

describe('receipt text control characters',()=>{
  it('rejects every previously forbidden control character in all three text fields',()=>{
    for(const code of [...Array.from({length:32},(_,i)=>i),127]){
      const value='a'+String.fromCharCode(code)+'b'
      for(const key of ['receiptPhone','receiptAddress','receiptFooter'] as const){
        expect(()=>savePrintPreferences('a',{...DEFAULT_PRINT_PREFERENCES,[key]:value})).toThrow()
      }
    }
  })
})

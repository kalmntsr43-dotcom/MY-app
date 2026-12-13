import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createArabicPdf, createArabicReceiptPdf, sharePdfViaSystem, sharePdfViaWhatsApp, type PdfDocumentInput } from './pdfShare'

const originalDocument = globalThis.document
const originalWindow = globalThis.window
const originalNavigator = globalThis.navigator
const drawnText = vi.fn()
const drawnImage = vi.fn()
const input: PdfDocumentInput = {
  storeName: 'متجر النور',
  title: 'فاتورة بيع',
  reference: 'INV-001',
  date: '2026-12-08',
  rows: [{ label: 'سكر', detail: '2 حبة', amount: '1,000 ر.ي' }],
  totals: [{ label: 'الصافي', value: '1,000 ر.ي', emphasis: true }],
}

beforeEach(() => {
  drawnText.mockClear()
  drawnImage.mockClear()
  const context = {
    fillStyle: '',
    font: '',
    textAlign: 'right',
    direction: 'rtl',
    fillRect: () => undefined,
    fillText: drawnText,
    drawImage: drawnImage,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    stroke: () => undefined,
    strokeStyle: '',
  } as unknown as CanvasRenderingContext2D
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => context,
        toDataURL: () => 'data:image/jpeg;base64,/9j/2Q==',
      }),
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator })
})

describe('Arabic PDF generation', () => {
  it('creates a validly typed PDF file with a PDF header and xref table', async () => {
    const file = createArabicPdf(input, 'invoice.pdf')
    expect(file.type).toBe('application/pdf')
    expect(file.name).toBe('invoice.pdf')
    const content = await file.text()
    expect(content.startsWith('%PDF-1.4')).toBe(true)
    expect(content).toContain('xref\n0 6\n')
    expect(content).toContain('/Subtype /Image')
    expect(content).toContain('%%EOF')
  })

  it('renders configured contact and footer on sale PDFs with space for the existing totals',async()=>{
    const rows = Array.from({length:15},()=>input.rows[0])
    const totals=Array.from({length:6},(_,i)=>({label:'إجمالي '+i,value:'100'}))
    const file=createArabicPdf({...input,rows,totals,receiptContact:['هاتف: 777123456'],receiptFooter:'شكراً لكم'},'receipt.pdf')
    expect(await file.text()).toContain('/Count 2')
    expect(drawnText.mock.calls.filter(call=>call[0]==='هاتف: 777123456')).toHaveLength(2)
    expect(drawnText.mock.calls.filter(call=>call[0]==='شكراً لكم')).toEqual([['شكراً لكم',620,1628,1080]])
    expect(drawnText.mock.calls.find(call=>call[0]==='إجمالي 5')?.[2]).toBeLessThan(1628)
  })
  it('draws a bounded decoded logo on each sale receipt page and keeps the store name',async()=>{
    class TestImage {
      src=''
      naturalWidth=80
      naturalHeight=40
      async decode() {}
    }
    vi.stubGlobal('Image',TestImage)
    const file=await createArabicReceiptPdf({...input,rows:Array.from({length:16},()=>input.rows[0])},'logo.pdf','data:image/jpeg;base64,/9j/2Q==')
    expect(await file.text()).toContain('/Count 2')
    expect(drawnImage).toHaveBeenCalledTimes(2)
    expect(drawnImage.mock.calls[0].slice(1)).toEqual([80,40,160,80])
    expect(drawnText.mock.calls.filter(call=>call[0]===input.storeName)).toEqual([[input.storeName,1160,120,880],[input.storeName,1160,120,880]])
  })
  it('does not fetch remote logos or silently produce a receipt with a failed logo',async()=>{
    await expect(createArabicReceiptPdf(input,'logo.pdf','https://example.com/logo.jpg')).rejects.toThrow('شعار الفاتورة غير صالح')
    vi.stubGlobal('Image',class {src='';async decode(){throw Error('bad image')}})
    await expect(createArabicReceiptPdf(input,'logo.pdf','data:image/jpeg;base64,/9j/2Q==')).rejects.toThrow('تعذر قراءة شعار الفاتورة')
    expect(drawnImage).not.toHaveBeenCalled()
  })
  it('splits long statements into multiple PDF pages', async () => {
    const rows = Array.from({ length: 16 }, (_, index) => ({
      label: `صنف ${index + 1}`,
      detail: '1 حبة',
      amount: '100 ر.ي',
    }))
    const file = createArabicPdf({ ...input, rows }, 'statement.pdf')
    const content = await file.text()
    expect(content).toContain('/Count 2')
    expect(content).toContain('xref\n0 9\n')
  })
})


describe('System PDF sharing', () => {
  it('shares a PDF file through the operating-system share sheet when supported', async () => {
    const file = new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' })
    const canShare = vi.fn(() => true)
    const share = vi.fn(async () => undefined)
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { canShare, share } })
    const result = await sharePdfViaSystem(file, 'فاتورة بيع', 'فاتورتك من المحل')
    expect(result).toBe('shared')
    expect(canShare).toHaveBeenCalledWith({ files: [file] })
    expect(share).toHaveBeenCalledWith({ files: [file], title: 'فاتورة بيع', text: 'فاتورتك من المحل' })
  })
  it.each(['expired-gesture','share-denied'] as const)('downloads the prepared PDF when system sharing is unavailable: %s',async(mode)=>{
    const click=vi.fn()
    const share=vi.fn(async()=>{throw new DOMException('Sharing denied','NotAllowedError')})
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{canShare:()=>true,share,userActivation:{isActive:mode!=='expired-gesture'}}})
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({style:{},click,remove:vi.fn()}),body:{appendChild:vi.fn()}}})
    Object.defineProperty(globalThis,'window',{configurable:true,value:{setTimeout:vi.fn()}})
    const createObjectURL=vi.fn(()=> 'blob:invoice')
    vi.stubGlobal('URL',{createObjectURL,revokeObjectURL:vi.fn()})
    const file=new File(['pdf'],'invoice.pdf',{type:'application/pdf'})
    expect(await sharePdfViaSystem(file,'فاتورة','نص')).toBe('downloaded')
    expect(share).toHaveBeenCalledTimes(mode==='expired-gesture'?0:1)
    expect(createObjectURL).toHaveBeenCalledWith(file)
    expect(click).toHaveBeenCalledOnce()
  })
  it('does not download or retry a share explicitly cancelled by the user',async()=>{
    const share=vi.fn(async()=>{throw new DOMException('Cancelled','AbortError')})
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{canShare:()=>true,share,userActivation:{isActive:true}}})
    const createObjectURL=vi.fn()
    vi.stubGlobal('URL',{createObjectURL,revokeObjectURL:vi.fn()})
    await expect(sharePdfViaSystem(new File(['pdf'],'invoice.pdf'),'فاتورة','نص')).rejects.toHaveProperty('name','AbortError')
    expect(share).toHaveBeenCalledOnce()
    expect(createObjectURL).not.toHaveBeenCalled()
  })
  it('downloads the PDF when file sharing is not supported', async () => {
    const click = vi.fn(), remove = vi.fn(), appendChild = vi.fn(), timeout = vi.fn()
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} })
    Object.defineProperty(globalThis, 'document', { configurable: true, value: {
      createElement: () => ({ style: {}, click, remove, href: '', download: '' }), body: { appendChild },
    } })
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout: timeout } })
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:invoice', revokeObjectURL: vi.fn() })
    const result = await sharePdfViaSystem(new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' }), 'فاتورة', 'نص')
    expect(result).toBe('downloaded')
    expect(appendChild).toHaveBeenCalledOnce()
    expect(click).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledOnce()
    expect(timeout).toHaveBeenCalledOnce()
  })
})

describe('WhatsApp PDF sharing fallback', () => {
  it('downloads the PDF and opens the customer WhatsApp chat when file sharing is unavailable', async () => {
    const click = vi.fn()
    const remove = vi.fn()
    const appendChild = vi.fn()
    const chat = { opener: window }
    const open = vi.fn(() => chat as unknown as Window)
    const revoke = vi.fn()
    const timeout = vi.fn()
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    })
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement: () => ({ style: {}, click, remove, href: '', download: '' }),
        body: { appendChild },
      },
    })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { open, setTimeout: timeout },
    })
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:invoice', revokeObjectURL: revoke })

    const result = await sharePdfViaWhatsApp(new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' }), '967777777777', 'فاتورتك')
    expect(result).toBe('downloaded')
    expect(appendChild).toHaveBeenCalledOnce()
    expect(click).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledWith(expect.stringContaining('https://wa.me/967777777777'), '_blank')
    expect(chat.opener).toBeNull()
    expect(timeout).toHaveBeenCalledOnce()
  })

  it('reports when the browser blocks opening WhatsApp', async () => {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} })
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement: () => ({ style: {}, click: () => undefined, remove: () => undefined }),
        body: { appendChild: () => undefined },
      },
    })
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { open: () => null, setTimeout: () => 0 } })
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:invoice', revokeObjectURL: () => undefined })

    const result = await sharePdfViaWhatsApp(new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' }), '967777777777', 'فاتورتك')
    expect(result).toBe('downloaded-popup-blocked')
    vi.unstubAllGlobals()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportRow } from './invoiceImport'

const mocks=vi.hoisted(()=>({
  getDocument:vi.fn(),
  ocr:vi.fn(),
  destroy:vi.fn(),
  getPage:vi.fn()
}))
vi.mock('pdfjs-dist/legacy/build/pdf.mjs',()=>({getDocument:mocks.getDocument,GlobalWorkerOptions:{}}))
vi.mock('./invoiceOcr',()=>({readInvoiceImage:mocks.ocr}))
import {readInvoicePdf} from './readInvoicePdf'

const item=(str:string,x:number,y:number)=>({str,transform:[1,0,0,1,x,-y],width:str.length*5,height:10})
const header=['item','qty','unit','unit cost','total'].map((s,i)=>item(s,i*100,10))
const data=['Rice','2','piece','100','200'].map((s,i)=>item(s,i*100,30))
const scanned:ImportRow={name:'Sugar',barcode:'',quantity:'3',unit:'piece',cost:'50',total:'150',lot:'',expiry:'',made:'',location:''}
function page(items:ReturnType<typeof item>[],textFails=false){
  return {
    getTextContent:vi.fn(async()=>{if(textFails)throw new Error('broken text');return {items}}),
    getViewport:vi.fn(({scale}:{scale:number})=>({width:600*scale,height:800*scale})),
    render:vi.fn(()=>({promise:Promise.resolve()}))
  }
}
function prepare(pages:ReturnType<typeof page>[]){
  mocks.getPage.mockImplementation(async(n:number)=>pages[n-1])
  mocks.getDocument.mockReturnValue({promise:Promise.resolve({numPages:pages.length,getPage:mocks.getPage}),destroy:mocks.destroy})
  return new File(['test'],'invoice.pdf',{type:'application/pdf'})
}
let canvas:{width:number;height:number;getContext:()=>object}
beforeEach(()=>{
  vi.resetAllMocks()
  mocks.destroy.mockResolvedValue(undefined)
  mocks.ocr.mockResolvedValue([scanned])
  canvas={width:0,height:0,getContext:()=>({})}
  vi.stubGlobal('document',{createElement:()=>canvas})
})
afterEach(()=>vi.unstubAllGlobals())
describe('PDF text-layer recovery',()=>{
  it('retains native extraction for valid text pages',async()=>{
    const p=page([...header,...data])
    expect(await readInvoicePdf(prepare([p]))).toMatchObject([{name:'Rice',quantity:'2',total:'200'}])
    expect(mocks.ocr).not.toHaveBeenCalled()
    expect(p.render).not.toHaveBeenCalled()
    expect(mocks.destroy).toHaveBeenCalledOnce()
  })
  it('uses OCR when a scanned page has only a searchable title',async()=>{
    const p=page([item('Invoice 123',0,10)])
    const rows=await readInvoicePdf(prepare([page([...header,...data]),p]))
    expect(rows.map(r=>r.name)).toEqual(['Rice','Sugar'])
    expect(p.render).toHaveBeenCalledOnce()
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
  })
  it('falls back when text extraction fails',async()=>{
    expect(await readInvoicePdf(prepare([page([],true)]))).toEqual([scanned])
    expect(mocks.ocr).toHaveBeenCalledOnce()
  })
  it('rejects the complete invoice if a later page cannot be read',async()=>{
    mocks.ocr.mockRejectedValueOnce(new Error('OCR failed'))
    await expect(readInvoicePdf(prepare([page([...header,...data]),page([])]))).rejects.toThrow('الصفحة 2 من 2')
    expect(mocks.destroy).toHaveBeenCalledOnce()
    expect(canvas.width).toBe(0)
  })
  it('does not bypass the image-page limit',async()=>{
    await expect(readInvoicePdf(prepare(Array.from({length:6},()=>page([]))))).rejects.toThrow('الحد الأقصى 5 صفحات')
    expect(mocks.ocr).toHaveBeenCalledTimes(5)
  })
})

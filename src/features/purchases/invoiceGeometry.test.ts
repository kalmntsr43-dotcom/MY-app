import {describe,it,expect} from 'vitest'
import {tableFromTokens,type InvoiceToken} from './invoiceGeometry'
const row=(texts:string[],y:number):InvoiceToken[]=>texts.map((text,i)=>({x:i*100,y,width:text.length*5,height:10,text}))
describe('invoice geometry',()=>{
  it('extracts PDF and OCR table with multiword cells',()=>{
    const h=row(['item','barcode','qty','unit','unit cost','total'],10)
    h.splice(4,1,{x:400,y:10,width:20,height:10,text:'unit'},{x:424,y:10,width:20,height:10,text:'cost'})
    const data=row(['Rice','001','2','piece','100','200'],30)
    expect(tableFromTokens([...h,...data])[0]).toMatchObject({name:'Rice',barcode:'001',quantity:'2',total:'200'})
  })
  it('refuses a page without recognizable headers',()=>expect(()=>tableFromTokens(row(['Rice','200'],10))).toThrow())
})

import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { tableFromTokens, type InvoiceToken } from './invoiceGeometry'
import type { ImportRow } from './invoiceImport'
GlobalWorkerOptions.workerSrc=workerUrl
export async function readInvoicePdf(file:File):Promise<ImportRow[]>{
  const task=getDocument({data:new Uint8Array(await file.arrayBuffer()),stopAtErrors:true,disableFontFace:true})
  try{
    const doc=await task.promise
    if(doc.numPages>20)throw new Error('الحد الأقصى 20 صفحة')
    const rows:ImportRow[]=[]
    let imagePages=0
    for(let n=1;n<=doc.numPages;n++){
      const page=await doc.getPage(n)
      const content=await page.getTextContent()
      const tokens:InvoiceToken[]=content.items.flatMap(item=>'str' in item&&item.str.trim()?[{x:item.transform[4],y:-item.transform[5],width:item.width,height:item.height||10,text:item.str.trim()}]:[])
      let pageRows:ImportRow[]
      if(tokens.length>0){
        pageRows=tableFromTokens(tokens)
      }else{
        if(++imagePages>5)throw new Error('الحد الأقصى 5 صفحات مصورة في الدفعة الواحدة')
        const base=page.getViewport({scale:1})
        const viewport=page.getViewport({scale:Math.min(2.5,2400/Math.max(base.width,base.height))})
        const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
        const ctx=canvas.getContext('2d')
        if(!ctx)throw new Error('تعذر تجهيز صفحة الفاتورة')
        try{
          await page.render({canvas,canvasContext:ctx,viewport}).promise
          pageRows=await (await import('./invoiceOcr')).readInvoiceImage(canvas)
        }finally{canvas.width=0;canvas.height=0}
      }
      rows.push(...pageRows)
      if(rows.length>100)throw new Error('الحد الأقصى 100 بند')
    }
    return rows
  }finally{await task.destroy()}
}

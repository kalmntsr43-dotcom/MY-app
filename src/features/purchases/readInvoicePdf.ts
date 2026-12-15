import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { tableFromTokens, type InvoiceToken } from './invoiceGeometry'
import type { ImportRow } from './invoiceImport'
GlobalWorkerOptions.workerSrc=workerUrl

// A scanned invoice can have a searchable title or an incomplete text layer.
// Text alone is not evidence that the item table is actually readable.
function canRetryAsImage(error:unknown):boolean {
  return error instanceof Error && (
    error.message.startsWith('لم نتعرف على عناوين جدول الفاتورة') ||
    error.message === 'اختر فاتورة تضم من 1 إلى 100 بند'
  )
}
function messageOf(error:unknown):string {
  return error instanceof Error ? error.message : 'تعذرت قراءة الصفحة'
}
export async function readInvoicePdf(file:File):Promise<ImportRow[]>{
  const task=getDocument({data:new Uint8Array(await file.arrayBuffer()),stopAtErrors:true,disableFontFace:true})
  try{
    const doc=await task.promise
    if(doc.numPages>20)throw new Error('الحد الأقصى 20 صفحة')
    const rows:ImportRow[]=[]
    let imagePages=0
    for(let n=1;n<=doc.numPages;n++){
      try {
        const page=await doc.getPage(n)
        let tokens:InvoiceToken[]=[]
        try {
          const content=await page.getTextContent()
          tokens=content.items.flatMap(item=>'str' in item&&item.str.trim()?[{x:item.transform[4],y:-item.transform[5],width:item.width,height:item.height||10,text:item.str.trim()}]:[])
        }catch{
          // A broken text layer is still potentially readable as a rendered image.
        }
        let pageRows:ImportRow[]|undefined
        if(tokens.length>0){
          try{
            pageRows=tableFromTokens(tokens)
          }catch(error){
            // Do not use OCR to bypass structural, row-limit or identity errors.
            if(!canRetryAsImage(error))throw error
          }
        }
        if(!pageRows){
          if(++imagePages>5)throw new Error('الحد الأقصى 5 صفحات مصورة في الدفعة الواحدة')
          const base=page.getViewport({scale:1})
          const viewport=page.getViewport({scale:Math.min(2.5,2400/Math.max(base.width,base.height))})
          const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
          try{
            const ctx=canvas.getContext('2d')
            if(!ctx)throw new Error('تعذر تجهيز صفحة الفاتورة')
            await page.render({canvas,canvasContext:ctx,viewport}).promise
            pageRows=await (await import('./invoiceOcr')).readInvoiceImage(canvas)
          }finally{canvas.width=0;canvas.height=0}
        }
        if(!pageRows.length)throw new Error('لم يتم العثور على بنود في الصفحة')
        rows.push(...pageRows)
        if(rows.length>100)throw new Error('الحد الأقصى 100 بند')
      }catch(error){
        // Never return a partial invoice as if all pages were imported.
        throw new Error('الصفحة '+n+' من '+doc.numPages+': '+messageOf(error)+'؛ راجع الصفحة أو اختر نسخة أوضح.')
      }
    }
    return rows
  }finally{await task.destroy()}
}

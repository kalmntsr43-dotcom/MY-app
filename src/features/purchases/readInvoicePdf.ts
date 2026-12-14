import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { invoiceHeader, parseInvoiceTable } from './invoiceImport'

GlobalWorkerOptions.workerSrc=workerUrl
type Cell={x:number;y:number;text:string}
/** Recognise only a simple single-line table with explicit headers. No OCR,
 * no guessed values, no silent dropping of unfamiliar rows. */
export async function readInvoicePdf(file:File) {
  const task=getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,stopAtErrors:true,disableFontFace:true})
  try {
    const doc=await task.promise
    if(doc.numPages>20) throw new Error('الحد الأقصى 20 صفحة')
    const table:string[][]=[]
    for(let n=1;n<=doc.numPages;n++){
      const page=await doc.getPage(n)
      const content=await page.getTextContent()
      const cells:Cell[]=content.items.flatMap(item=>'str' in item&&item.str.trim()?[{x:item.transform[4],y:item.transform[5],text:item.str.trim()}]:[])
      if(!cells.length) throw new Error('هذه صفحة مصورة أو لا تحتوي نصاً قابلاً للاستخراج؛ استخدم Excel أو CSV حالياً')
      const rows:Cell[][]=[]
      for(const cell of cells.sort((a,b)=>b.y-a.y||a.x-b.x)){
        const row=rows.at(-1)
        if(row&&Math.abs(row[0].y-cell.y)<=3)row.push(cell);else rows.push([cell])
      }
      let header:Cell[]|undefined
      for(const row of rows){
        const sorted=row.sort((a,b)=>a.x-b.x)
        const values=sorted.map(c=>c.text)
        if(invoiceHeader(values)){
          if(table.length&&JSON.stringify(table[0])!==JSON.stringify(values)) throw new Error('تغير ترتيب أعمدة الفاتورة')
          if(!table.length)table.push(values)
          header=sorted
          continue
        }
        if(!header) continue
        if(sorted.length!==header.length) throw new Error('تنسيق PDF غير واضح أو يحتوي ترويسة/مجاميع إضافية؛ استخدم النموذج Excel أو CSV')
        // Same column order, never infer missing cells or amounts.
        table.push(values)
        if(table.length>101)throw new Error('الحد الأقصى 100 بند')
      }
      if(!header)throw new Error('لم نجد جدولاً بعناوين واضحة في إحدى الصفحات')
    }
    return parseInvoiceTable(table)
  } finally {await task.destroy()}
}

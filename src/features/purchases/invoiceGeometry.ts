import { invoiceColumn, invoiceHeader, parseInvoiceTable, type ImportRow } from './invoiceImport'

export type InvoiceToken = { x: number; y: number; width: number; height: number; text: string }
type Column={x:number;end:number;label:string}
function orderedText(tokens:InvoiceToken[]):string{
  const parts=[...tokens].sort((a,b)=>a.x-b.x)
  // The invoice is reviewed against the original, not assumed to be correct.
  if(parts.filter(p=>/[\u0600-\u06ff]/.test(p.text)).length>parts.length/2)parts.reverse()
  return parts.map(t=>t.text).join(' ').trim()
}
function rowsOf(tokens:InvoiceToken[]){
  const rows:InvoiceToken[][]=[]
  for(const token of [...tokens].filter(t=>t.text.trim()&&[t.x,t.y,t.width,t.height].every(Number.isFinite)).sort((a,b)=>a.y-b.y||a.x-b.x)){
    const row=rows.at(-1)
    if(row&&Math.abs(row[0].y-token.y)<=Math.max(3,Math.min(row[0].height,token.height)*.45))row.push(token)
    else rows.push([token])
  }
  return rows.map(row=>row.sort((a,b)=>a.x-b.x))
}
function headerCandidates(row:InvoiceToken[]):Column[]|null{
  // Recognize multiword headers (Arabic and English). Search bounded to prevent
  // pathological OCR output consuming the UI thread.
  if(row.length>24)return null
  let attempts=0
  function search(index:number,columns:Column[]):Column[]|null{
    if(++attempts>4000)return null
    if(index===row.length)return invoiceHeader(columns.map(c=>c.label))?columns:null
    for(let length=1;length<=Math.min(4,row.length-index);length++){
      const words=row.slice(index,index+length)
      const labels=[orderedText(words),words.map(w=>w.text).join(' ')]
      for(const label of new Set(labels)){
        const key=invoiceColumn(label)
        if(!key||columns.some(c=>invoiceColumn(c.label)===key))continue
        const found=search(index+length,[...columns,{x:words[0].x,end:Math.max(...words.map(w=>w.x+w.width)),label}])
        if(found)return found
      }
    }
    return null
  }
  return search(0,[])
}
/** Geometry for OCR words and fragmented PDF text. Never discards an
 * unrecognised line below a header; missing cells are explicit review fields. */
export function tableFromTokens(tokens:InvoiceToken[]):ImportRow[]{
  if(tokens.length>12000)throw new Error('الفاتورة تحتوي نصاً أكثر من الحد المدعوم')
  const rows=rowsOf(tokens)
  let columns:Column[]|null=null
  const table:string[][]=[]
  for(const row of rows){
    const header=headerCandidates(row)
    if(header){
      if(table.length&&JSON.stringify(table[0])!==JSON.stringify(header.map(c=>c.label)))throw new Error('تغير ترتيب الأعمدة؛ راجع الملف')
      columns=header
      if(!table.length)table.push(header.map(c=>c.label))
      continue
    }
    if(!columns)continue
    const current=columns
    const cells:InvoiceToken[][]=current.map(()=>[])
    for(const token of row){
      const center=token.x+token.width/2
      let index=current.findIndex((c,i)=>i===current.length-1||center<(c.end+current[i+1].x)/2)
      if(index<0)index=current.length-1
      cells[index].push(token)
    }
    const values=cells.map(orderedText)
    // A printed summary is not an item. The user must still enter and
    // reconcile the original total independently.
    const nonempty=values.filter(Boolean)
    if(nonempty.length===2&&/^(الإجمالي|اجمالي الفاتورة|الإجمالي الكلي|المجموع|grand total|total)$/i.test(nonempty[0])&&/^[\d٠-٩۰-۹,]+$/.test(nonempty[1]))continue
    table.push(values)
    if(table.length>101)throw new Error('الحد الأقصى 100 بند')
  }
  if(!columns)throw new Error('لم نتعرف على عناوين جدول الفاتورة. استخدم النموذج أو انقل النص إلى جدول المراجعة.')
  return parseInvoiceTable(table)
}

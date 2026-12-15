import { useRef,useState,type ReactNode } from 'react'
import { FileUp } from 'lucide-react'
import { InvoiceSource } from './InvoiceSource'
import type { Product,ProductVariant,Supplier } from '../../domain/types'
import type { Line } from '../../data/pharmacyCloud'
import { formatMoney, parseIntegerAmount, sumSafeIntegers } from '../../domain/money'
import { invoiceColumns, readInvoiceFile, matchedProduct, validateImportRow, checkInvoiceTotal, type ImportRow,type ReviewRow,type RetailImportLine } from './invoiceImport'

export type ImportedDraft={retail:RetailImportLine[];pharmacy:Line[];supplierId:string;reference:string;total:number;credit:boolean;cashPaid:string}
type Props={products:Product[];variants?:ProductVariant[];suppliers:Supplier[];pharmacy?:boolean;today:string;disabled:boolean;onApply:(draft:ImportedDraft)=>void|Promise<void>;renderDefinition?:(row:ImportRow,onSaved:(p:Product)=>void,onCancel:()=>void)=>ReactNode}
export function InvoiceImport({products,variants=[],suppliers,pharmacy=false,today,disabled,onApply,renderDefinition}:Props){
  const [open,setOpen]=useState(false),[rows,setRows]=useState<ReviewRow[]>([]),[supplier,setSupplier]=useState(''),[reference,setReference]=useState(''),[declared,setDeclared]=useState(''),[cash,setCash]=useState(''),[credit,setCredit]=useState(false),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [definitionIndex,setDefinitionIndex]=useState<number|null>(null)
  const [files,setFiles] = useState<File[]>([])
  const [selection,setSelection] = useState(0)
  const [quick,setQuick] = useState(false)
  const unavailable = busy || disabled || definitionIndex !== null
  function choose(next:File[], direct=false) {
    if (unavailable) return
    setFiles(next)
    setSelection(value => value + 1)
    setQuick(direct)
    setError('')
    setReviewed(false)
    setRows([])
    if (next[0] && direct) void read(next[0])
  }
  function remove(index:number) {
    if (unavailable) return
    if (!index && rows.length && !window.confirm('إزالة الملف ستلغي مراجعة بنوده الحالية. هل تريد المتابعة؟')) return
    const next = files.filter((_, i) => i !== index)
    if (index === 0) choose(next)
    else setFiles(next)
  }
  const [newProducts,setNewProducts]=useState<Product[]>([])
  const allProducts=[...products,...newProducts.filter(p=>!products.some(x=>x.id===p.id))]
  const generation=useRef(0)
  const locks=useRef(false)
  const checks=rows.map(row=>{try{return {value:validateImportRow(row,allProducts,variants,pharmacy,today),error:''}}catch(e){return {value:null,error:e instanceof Error?e.message:'راجع السطر'}}})
  let total:number|null=null
  try{if(checks.length&&checks.every(c=>c.value))total=sumSafeIntegers(checks.map(c=>c.value!.total))}catch{/* invalid aggregate cannot be applied */}
  function patch(i:number,change:Partial<ReviewRow>){setReviewed(false);setRows(current=>current.map((r,j)=>i===j?{...r,...change}:r))}
  async function read(file:File){
    if(locks.current||disabled||definitionIndex!==null)return
    const id=++generation.current;setBusy(true);setError('');setRows([]);setReviewed(false);setDeclared('');setCash('');setCredit(false);setSupplier('');setReference('')
    try{
      const imported=await readInvoiceFile(file)
      if(generation.current===id)setRows(imported.map(r=>({...r,productId:matchedProduct(r,allProducts),variantId:''})))
    }catch(e){if(generation.current===id)setError(e instanceof Error?e.message:'تعذرت القراءة')}
    finally{if(generation.current===id)setBusy(false)}
  }
  async function apply(){
    if(locks.current||disabled||busy||!reviewed||definitionIndex!==null)return
    locks.current=true;setBusy(true);setError('')
    try{
      if(!suppliers.some(s=>s.id===supplier)||!reference.trim()||reference.trim().length>100)throw new Error('حدد المورد ورقم فاتورته الأصلي')
      const checked=rows.map(r=>validateImportRow(r,allProducts,variants,pharmacy,today))
      const amount=checkInvoiceTotal(checked,declared)
      const paid=pharmacy?(credit?0:amount):parseIntegerAmount(cash)
      if(paid<0||paid>amount)throw new Error('راجع المدفوع النقدي')
      await onApply({retail:checked.flatMap(c=>c.retail?[c.retail]:[]),pharmacy:checked.flatMap(c=>c.pharmacy?[c.pharmacy]:[]),supplierId:supplier,reference:reference.trim(),total:amount,credit,cashPaid:String(paid)})
      setRows([]);setReviewed(false);setOpen(false)
      setFiles(previous => previous.slice(1))
      setSelection(value => value + 1)
      setQuick(false)
    }catch(e){setError(e instanceof Error?e.message:'تعذر نقل المسودة')}
    finally{locks.current=false;setBusy(false)}
  }
  const issues = checks.filter(check => !check.value).length
  const step = rows.length ? 3 : files.length ? 2 : 1
  return <div className="invoice-journey mt-3 min-w-0" dir="rtl">
    <button type="button" disabled={disabled||busy||definitionIndex!==null} className="ui-button ui-button-secondary w-full" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><FileUp size={18}/> استيراد فاتورة</button>
    {!open && files.length > 0 && <p className="invoice-waiting">متبقٍ في هذه الشاشة {files.length} من الملفات. أكمل المسودة قبل الانتقال إلى التالية.</p>}
    {open&&<section className="invoice-workspace" aria-label="استيراد ومراجعة الفاتورة">
      <ol className="invoice-progress">
        {['المصدر','المعاينة','المراجعة'].map((title,index) => <li key={title} aria-current={step === index + 1 ? 'step' : undefined} data-reached={step >= index + 1}>{index+1} · {title}</li>)}
      </ol>
      <h3>{rows.length ? 'طابِق البنود مع الأصل' : files.length ? 'تحقّق من الملف' : 'أين فاتورة المورد؟'}</h3>
      <p className="invoice-help">تتم القراءة على جهازك. لا تتغير الأرصدة حتى تحفظ عملية الشراء.</p>
      <InvoiceSource key={selection} files={files} disabled={unavailable} choose={choose} remove={remove}
        reviewing={rows.length > 0 || (quick && busy)} read={file => void read(file)} />
      <details className="invoice-instructions"><summary>الصيغ المدعومة ونموذج الأعمدة</summary>
        <p>صورة JPG أو PNG أو WebP أو ملف PDF أو Excel بصيغة XLSX أو CSV. الحد 8 ميجابايت لكل ملف. قد تحتاج إلى اتصال لتحميل نماذج القراءة أول مرة.</p>
        <a className="ui-button ui-button-secondary text-xs" download="purchase-invoice.csv" href={'data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+invoiceColumns.join(',')+'\n')}>تنزيل نموذج الأعمدة</a>
      </details>
      {busy&&<p role="status">جارٍ قراءة الفاتورة أو تجهيز المسودة…</p>}
      {rows.length>0&&<>
        <p className="invoice-checks" role="status" data-errors={issues > 0}>
          {rows.length} من البنود · {issues ? 'تحتاج إلى تصحيح '+issues+' من البنود' : 'افتح أي بند لمراجعة المطابقة أو تعديل القيم'}
        </p>
        <label className="block text-sm">المورد<select aria-label="مورد الفاتورة المستوردة" className="ui-field mt-1" value={supplier} disabled={busy||disabled} onChange={e=>{setSupplier(e.target.value);setReviewed(false)}}><option value="">اختر المورد المسجل</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="block text-sm">رقم فاتورة المورد<input aria-label="رقم الفاتورة المستوردة" className="ui-field mt-1" value={reference} maxLength={100} disabled={busy||disabled} onChange={e=>{setReference(e.target.value);setReviewed(false)}}/></label>
        {rows.map((r,i)=><details data-issue={Boolean(checks[i].error)} key={i} className="border border-[var(--ds-line)] rounded-xl p-3" open={checks[i].value?undefined:true}>
          <summary className="cursor-pointer font-bold">{i+1}. {r.name||r.barcode} · {r.quantity} {r.unit} · {r.total} ر.ي</summary>
          <p className="text-xs mt-2">{r.barcode?'باركود: '+r.barcode:''}</p>
          <label className="block text-sm mt-2">مطابقة الصنف<select aria-label="مطابقة الصنف" className="ui-field mt-1" value={r.productId} disabled={busy||disabled} onChange={e=>patch(i,{productId:e.target.value,variantId:''})}><option value="">اختر صنفاً مسجلاً</option>{allProducts.filter(p=>!p.archived).map(p=><option key={p.id} value={p.id}>{[p.name,p.attributes?.strength,p.attributes?.form,p.attributes?.maker].filter(Boolean).join(' · ')}</option>)}</select></label>
          {!r.productId&&<div className="mt-2"><p className="text-xs">الصنف غير مطابق. اختر صنفاً موجوداً أو عرّفه بعد التحقق من البيانات.</p>{renderDefinition&&definitionIndex===null&&<button type="button" className="ui-button ui-button-secondary text-xs mt-2" disabled={disabled||busy} onClick={()=>{setReviewed(false);setDefinitionIndex(i)}}>تعريف صنف جديد</button>}</div>}
          {definitionIndex===i&&renderDefinition?.(r,p=>{setNewProducts(current=>[...current.filter(x=>x.id!==p.id),p]);patch(i,{productId:p.id,variantId:''});setDefinitionIndex(null)},()=>setDefinitionIndex(null))}
          {!pharmacy&&variants.some(v=>!v.archived&&v.productId===r.productId)&&<label className="block text-sm">الخيار<select className="ui-field" value={r.variantId} disabled={busy||disabled} onChange={e=>patch(i,{variantId:e.target.value})}><option value="">اختر الخيار</option>{variants.filter(v=>!v.archived&&v.productId===r.productId).map(v=><option key={v.id} value={v.id}>{[v.size,v.color,v.model,v.sku,v.barcode].filter(Boolean).join(' · ')||v.id}</option>)}</select></label>}
          <div className="grid grid-cols-2 gap-2 mt-2">{(pharmacy?['quantity','unit','cost','total','lot','expiry','made','location']:['quantity','unit','cost','total']).map(key=>{const k=key as keyof ReviewRow;const labels:Record<string,string>={quantity:'الكمية',unit:'الوحدة',cost:pharmacy?'تكلفة الوحدة الأساسية':'التكلفة',total:'إجمالي البند',lot:'التشغيلة',expiry:'الصلاحية',made:'الإنتاج',location:'موقع التخزين'};return <label key={k} className="text-xs min-w-0">{labels[k]}<input className="ui-field mt-1" value={r[k]} type={k==='expiry'||k==='made'?'date':'text'} disabled={busy||disabled} onChange={e=>patch(i,{[k]:e.target.value})}/></label>})}</div>
          {checks[i].error&&<p className="invoice-warning">{checks[i].error}</p>}
        </details>)}
        <p className="text-sm font-bold">مجموع البنود: {total===null?'راجع البنود':formatMoney(total)}</p>
        <label className="block text-sm">إجمالي الفاتورة الأصلية (للمطابقة)<input aria-label="إجمالي الفاتورة المستوردة" inputMode="numeric" className="ui-field" value={declared} disabled={busy||disabled} onChange={e=>{setDeclared(e.target.value);setReviewed(false)}}/></label>
        {pharmacy?<label className="block text-sm">السداد<select className="ui-field" value={credit?'credit':'cash'} disabled={busy||disabled} onChange={e=>{setCredit(e.target.value==='credit');setReviewed(false)}}><option value="cash">نقداً</option><option value="credit">آجلاً</option></select></label>:<label className="block text-sm">المدفوع نقداً (صفر للآجل)<input aria-label="المدفوع نقداً للفاتورة المستوردة" className="ui-field" inputMode="numeric" value={cash} disabled={busy||disabled} onChange={e=>{setCash(e.target.value);setReviewed(false)}}/></label>}
        <p className="invoice-help">بعد النقل، راجع مسودة الشراء ثم احفظها من شاشة المشتريات.</p>
        <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={reviewed} disabled={busy||disabled} onChange={e=>setReviewed(e.target.checked)}/> راجعت كل البنود والوحدات والأسعار مقابل الأصل</label>
        <button type="button" className="ui-button ui-button-primary w-full" disabled={busy||disabled||definitionIndex!==null||!reviewed||checks.some(c=>!c.value)} onClick={()=>void apply()}>نقل إلى مسودة الشراء</button>
      </>}
      {error&&<p role="alert" className="invoice-warning">{error}</p>}
      <button type="button" className="invoice-fold" disabled={unavailable} onClick={() => setOpen(false)}>طيّ الاستيراد والعودة للمشتريات</button>
    </section>}
  </div>
}

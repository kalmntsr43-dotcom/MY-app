import {useRef,useState} from 'react'
import {db} from '../../data/db'
import {saveProduct} from '../../domain/products'
import {parseIntegerAmount} from '../../domain/money'
import {orderedProductCategories} from '../../components/activityPresentation'
import type {Product,Store} from '../../domain/types'
import type {ImportRow} from './invoiceImport'
export function InlinePurchaseProduct({store,row,disabled,onSaved,onCancel}:{store:Store;row:ImportRow;disabled:boolean;onSaved:(p:Product)=>void;onCancel:()=>void}){
  const [name,setName]=useState(row.name),[category,setCategory]=useState(''),[barcode,setBarcode]=useState(row.barcode),[unit,setUnit]=useState<'piece'|'gram'>('piece'),[pack,setPack]=useState('1'),[retail,setRetail]=useState(''),[wholesale,setWholesale]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const lock=useRef(false)
  async function save(){
    if(lock.current||disabled)return
    lock.current=true;setBusy(true);setError('')
    try{
      const live=await db.stores.get(store.id)
      if(!live||!['owner','manager'].includes(live.role)||live.activity==='pharmacy')throw new Error('غير مصرح بإضافة صنف لهذا المحل')
      if(!name.trim()||!category.trim())throw new Error('أدخل الاسم والتصنيف')
      const price=parseIntegerAmount(retail),whole=wholesale.trim()?parseIntegerAmount(wholesale):price,count=unit==='gram'?1:parseIntegerAmount(pack)
      if(price<=0||whole<=0||count<=0)throw new Error('راجع سعر البيع ومعامل التعبئة')
      const product=await db.transaction('rw',[db.dayCloses,db.stores,db.products,db.productVariants,db.stockMovements,db.syncOutbox],async()=>{
        const duplicate=await db.products.where('storeId').equals(store.id).filter(p=>!p.archived&&p.name.trim().normalize('NFKC').toLowerCase()===name.trim().normalize('NFKC').toLowerCase()&&p.category===category.trim()).first()
        if(duplicate)throw new Error('يوجد صنف بهذا الاسم والتصنيف؛ اختره بدلاً من إنشاء نسخة')
        return saveProduct(store.id,{name,category,barcode:barcode.trim()||undefined,unit,unitsPerCarton:count,quantity:0,stockValue:0,lastKnownCost:0,retailPrice:price,wholesalePrice:whole,reorderLevel:0,archived:false})
      })
      onSaved(product)
    }catch(e){setError(e instanceof Error?e.message:'تعذر تعريف الصنف')}
    finally{lock.current=false;setBusy(false)}
  }
  return <div data-invoice-definition="retail" className="mt-3 rounded-xl border border-[var(--ds-line)] p-3 space-y-2">
    <p className="font-bold text-sm">تعريف صنف جديد دون رصيد</p><p className="text-xs">للصنف البسيط. الأصناف ذات المقاسات والخيارات الخاصة تُعرّف من شاشة المنتجات. لا يضاف المخزون إلا عند حفظ الشراء.</p>
    <label className="block text-xs">اسم الصنف الجديد<input className="ui-field" value={name} disabled={busy||disabled} onChange={e=>setName(e.target.value)}/></label>
    <label className="block text-xs">التصنيف<select aria-label="التصنيف" className="ui-field" value={category} disabled={busy||disabled} onChange={e=>setCategory(e.target.value)}><option value="">اختر التصنيف</option>{orderedProductCategories(store.activity,category).map(c=><option key={c} value={c}>{c}</option>)}</select></label>
    <label className="block text-xs">باركود الصنف (اختياري؛ تحقق أنه للوحدة وليس الكرتون)<input className="ui-field" value={barcode} disabled={busy||disabled} onChange={e=>setBarcode(e.target.value)}/></label>
    <label className="block text-xs">وحدة التخزين<select className="ui-field" value={unit} disabled={busy||disabled} onChange={e=>setUnit(e.target.value==='gram'?'gram':'piece')}><option value="piece">حبة / قطعة</option><option value="gram">وزن</option></select></label>
    {unit==='piece'&&<label className="block text-xs">عدد الحبات في الكرتون<input className="ui-field" inputMode="numeric" value={pack} disabled={busy||disabled} onChange={e=>setPack(e.target.value)}/></label>}
    <label className="block text-xs">سعر البيع {unit==='gram'?'للكيلو':'للحبة'}<input className="ui-field" inputMode="numeric" value={retail} disabled={busy||disabled} onChange={e=>setRetail(e.target.value)}/></label>
    <label className="block text-xs">سعر الجملة (اختياري)<input className="ui-field" inputMode="numeric" value={wholesale} disabled={busy||disabled} onChange={e=>setWholesale(e.target.value)}/></label>
    {error&&<p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
    <button type="button" disabled={busy||disabled} className="ui-button ui-button-primary" onClick={()=>void save()}>حفظ تعريف الصنف</button>
    <button type="button" disabled={busy} className="ui-button ui-button-secondary ms-2" onClick={onCancel}>رجوع</button>
  </div>
}

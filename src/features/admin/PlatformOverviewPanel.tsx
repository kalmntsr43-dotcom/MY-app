import {useEffect,useState} from 'react'
import {loadPlatformOverview,type PlatformOverview} from './platformOverview'
const number=(v:number)=>v.toLocaleString('ar-YE')
export function PlatformOverviewPanel({userId,revision}:{userId:string;revision:number}){
 const [data,setData]=useState<PlatformOverview|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0)
 useEffect(()=>{
  let active=true
  const lock=()=>{active=false;setData(null);setLoading(false);setError('يتطلب الملخص اتصالاً بالإنترنت.')}
  setData(null);setLoading(true);setError('')
  if(!navigator.onLine){lock();return}
  window.addEventListener('offline',lock)
  void loadPlatformOverview(userId).then(result=>{if(active)setData(result)}).catch(()=>{if(active)setError('تعذر تحميل ملخص المنصة. أعد المحاولة.')}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false;window.removeEventListener('offline',lock)}
 },[userId,revision,refresh])
 return <section aria-label="ملخص المنصة" className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-700 dark:bg-[#0b2035]">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-extrabold">نظرة عامة على المنصة</h2><p className="mt-1 text-xs text-slate-500">إحصائيات خادمية لجميع المحلات، لا تعتمد على حجم قائمة الحسابات.</p></div><button type="button" disabled={loading} className="ui-button ui-button-secondary" onClick={()=>setRefresh(v=>v+1)}>تحديث الملخص</button></div>
  {loading?<p role="status" className="mt-4 text-sm">جارٍ تحميل الملخص...</p>:error?<p role="alert" className="mt-4 text-sm text-red-700">{error}</p>:!data?<p className="mt-4 text-sm">ملخص المنصة لم يُفعّل على الخادم الحالي بعد.</p>:<>
   <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{[{label:'إجمالي المحلات',value:data.stores.total},{label:'محلات جديدة خلال 30 يومًا',value:data.stores.new_30_days},{label:'محلات مكتملة الإعداد',value:data.stores.onboarded},{label:'إجمالي حسابات المنصة',value:data.accounts.total}].map(item=><div key={item.label} className="rounded-xl border bg-slate-50 p-3 dark:bg-slate-800"><strong className="block text-2xl tabular-nums">{number(item.value)}</strong><span className="text-xs">{item.label}</span></div>)}</div>
   <div className="mt-4 grid gap-3 md:grid-cols-2"><div className="rounded-xl border p-4"><h3 className="font-bold">المحلات بحسب صلاحية حساب المالك</h3>{([{label:'تجربة مجانية',v:data.stores.trial},{label:'اشتراك فعّال',v:data.stores.subscription},{label:'منتهي',v:data.stores.expired},{label:'موقوف',v:data.stores.blocked},{label:'غير معروف',v:data.stores.unknown}]).map(i=><div key={i.label} className="mt-2 flex justify-between text-sm"><span>{i.label}</span><strong>{number(i.v)}</strong></div>)}</div><div className="rounded-xl border p-4"><h3 className="font-bold">المحلات بحسب النشاط</h3>{data.activities.length===0?<p className="mt-2 text-sm">لا توجد محلات.</p>:data.activities.map(a=><div key={a.activity} className="mt-2 flex justify-between text-sm"><span>{({mixed:'متعدد الأنشطة',restaurant:'مطعم',grocery:'بقالة',retail:'تجزئة'} as Record<string,string>)[a.activity]??a.activity}</span><strong>{number(a.total)}</strong></div>)}</div></div>
   <div className="mt-4 rounded-xl border p-4"><h3 className="font-bold">أكواد الاشتراكات واستخداماتها</h3><div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">{[{label:'الأكواد الصادرة',v:data.codes.issued},{label:'متاحة للاستخدام',v:data.codes.available},{label:'استخدامات شهرية',v:data.redemptions.monthly},{label:'استخدامات سنوية',v:data.redemptions.annual}].map(i=><div key={i.label}><strong className="block text-lg">{number(i.v)}</strong><span className="text-xs">{i.label}</span></div>)}</div><p className="mt-2 text-xs text-slate-500">الاستخدامات تراكمية، وليست عدد المشتركين الحاليين أو مبالغ مالية.</p></div>
   <div className="mt-4 rounded-xl border p-4"><h3 className="font-bold">صحة قاعدة البيانات</h3><div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">{[{label:'إصدار PostgreSQL',value:data.database.version},{label:'حجم قاعدة البيانات',value:(data.database.sizeBytes/1024/1024).toFixed(1)+' MB'},{label:'اتصالات نشطة',value:number(data.database.activeConnections)},{label:'تراجعات المعاملات',value:number(data.database.transactionsRolledBack)},{label:'حالات التعارض',value:number(data.database.deadlocks)},{label:'نسبة إصابة الذاكرة',value:data.database.cacheHitPercent===null?'غير متاحة':data.database.cacheHitPercent+'%'}].map(i=><div key={i.label}><strong className="block text-lg tabular-nums">{i.value}</strong><span className="text-xs text-slate-500">{i.label}</span></div>)}</div><p className="mt-2 text-xs text-slate-500">عدادات تراكمية منذ آخر إعادة ضبط لإحصاءات PostgreSQL، وليست إنذارات آنية.</p></div>
   <p className="mt-3 text-xs text-slate-500">وقت الملخص: {new Date(data.asOf).toLocaleString('ar-YE')}</p>
  </>}
 </section>
}

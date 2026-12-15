import {useEffect,useRef,useState,type FormEvent} from 'react'
import {readVerifiedSelf,updateVerifiedTrialIdentity,getSupabaseClient} from '../../supabaseClient'
import {finishTrialUpgrade,hasPendingTrialUpgrade,rememberTrialUpgrade,trialIdentityStep} from './trialIdentityState'

export function TrialIdentityPanel({userId,isAnonymous}:{userId:string;isAnonymous:boolean}){
 const [step,setStep]=useState<'email'|'password'|'none'>(isAnonymous?'email':'none')
 const [open,setOpen]=useState(false)
 const [done,setDone]=useState(false)
 const [email,setEmail]=useState('')
 const [password,setPassword]=useState('')
 const [confirm,setConfirm]=useState('')
 const [busy,setBusy]=useState(false)
 const [message,setMessage]=useState('')
 const [error,setError]=useState('')
 const lock=useRef(false)
 const active=useRef(true)
 const applicable=isAnonymous||hasPendingTrialUpgrade(userId)
 useEffect(()=>{
  active.current=true
  return()=>{active.current=false}
 },[])
 useEffect(()=>{
  if(!applicable||done)return
  let current=true
  const refresh=()=>void readVerifiedSelf(userId).then(user=>{
   if(current)setStep(trialIdentityStep(user,hasPendingTrialUpgrade(userId)))
  }).catch(()=>{if(current)setError('تعذر تأكيد حالة البريد. أعد الاتصال ثم حدّث الحالة.')})
  refresh()
  window.addEventListener('online',refresh)
  const visible=()=>{if(document.visibilityState==='visible')refresh()}
  document.addEventListener('visibilitychange',visible)
  return()=>{current=false;window.removeEventListener('online',refresh);document.removeEventListener('visibilitychange',visible)}
 },[applicable,userId,done])
 async function run(operation:()=>Promise<void>){
  if(lock.current)return
  lock.current=true;setBusy(true);setError('');setMessage('')
  try{await operation()}catch(caught){if(active.current)setError(caught instanceof Error?caught.message:'تعذر إكمال ربط الحساب. لا تسجل الخروج قبل اكتماله.')}
  finally{lock.current=false;if(active.current)setBusy(false)}
 }
 function refresh(){void run(async()=>{
  const user=await readVerifiedSelf(userId)
  const next=trialIdentityStep(user,hasPendingTrialUpgrade(userId))
  if(!active.current)return
  setStep(next)
  setMessage(next==='password'?'تم تأكيد البريد. عيّن كلمة مرور للدخول لاحقًا.':'إن لم يُؤكد البريد بعد، افتح رسالة التأكيد ثم حدّث الحالة.')
 })}
 function submitEmail(event:FormEvent){event.preventDefault();void run(async()=>{
  const normalized=email.trim().toLowerCase()
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))throw new Error('أدخل بريدًا إلكترونيًا صحيحًا.')
  const user=await readVerifiedSelf(userId)
  if(user.is_anonymous!==true)throw new Error('الحساب لم يعد مجهولاً؛ حدّث حالة البريد.')
  rememberTrialUpgrade(userId)
  await updateVerifiedTrialIdentity(userId,{email:normalized})
  if(active.current){setMessage('تم طلب ربط البريد. افتح رسالة التأكيد على هذا الجهاز، ثم اضغط تحديث حالة البريد. لا تسجل الخروج أو تمسح التخزين.');setEmail('')}
 })}
 function submitPassword(event:FormEvent){event.preventDefault();void run(async()=>{
  if(!hasPendingTrialUpgrade(userId))throw new Error('لم نجد عملية ربط معلقة لهذا الحساب.')
  if(password.length<8||password!==confirm)throw new Error('استخدم 8 أحرف على الأقل وتأكد من تطابق كلمتي المرور.')
  const verified=await readVerifiedSelf(userId)
  if(trialIdentityStep(verified,true)!=='password')throw new Error('أكد البريد أولاً.')
  await updateVerifiedTrialIdentity(userId,{password})
  const auth=getSupabaseClient().auth
  const {data:current,error:currentError}=await auth.getSession()
  if(currentError||current.session?.user.id!==userId)throw new Error('تغير الحساب المفتوح.')
  const {data,error:refreshError}=await auth.refreshSession()
  if(refreshError||data.user?.id!==userId||data.user.is_anonymous===true)throw new Error('تم طلب الحفظ، لكن تعذر تأكيد الجلسة. استخدم استعادة كلمة المرور للبريد المؤكد عند الحاجة.')
  finishTrialUpgrade(userId)
  if(active.current){setPassword('');setConfirm('');setDone(true);setMessage('تم تثبيت حسابك الحالي. بقي معرّف الحساب والمحل ومدة الاشتراك كما هي.')}
 })}
 if(done)return <p dir="rtl" role="status" className="border-b bg-emerald-50 px-4 py-3 text-center text-sm text-emerald-900">{message}</p>
 if(!applicable)return null
 return <section dir="rtl" id="trial-identity" className="border-b border-notice-200 bg-notice-50 p-3 text-sm text-slate-900" aria-label="تثبيت حساب التجربة">
  <div className="mx-auto max-w-lg">
   <button type="button" className="font-bold underline min-h-11" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>تثبيت حساب التجربة وربط البريد</button>
   <p className="mt-1">احتفظ بنفس المحل ومدة التجربة أو الاشتراك. لا تنشئ حسابًا آخر ولا تسجل الخروج قبل تأكيد بريدك.</p>
   {open&&<div className="mt-3 space-y-3">
    {step==='email'&&<form onSubmit={submitEmail} className="space-y-2"><label className="block font-semibold">البريد الإلكتروني لربط الحساب<input type="email" required value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" dir="ltr" className="mt-1 w-full rounded-xl border bg-white p-2" /></label><button type="submit" disabled={busy} className="ui-button ui-button-primary">إرسال تأكيد البريد</button></form>}
    {step==='password'&&<form onSubmit={submitPassword} className="space-y-2"><label className="block">كلمة مرور الحساب<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} className="mt-1 w-full rounded-xl border bg-white p-2" /></label><label className="block">تأكيد كلمة مرور الحساب<input type="password" required minLength={8} autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)} className="mt-1 w-full rounded-xl border bg-white p-2" /></label><button type="submit" disabled={busy} className="ui-button ui-button-primary">حفظ كلمة مرور الحساب</button></form>}
    {step==='none'&&<p>حدّث حالة البريد بعد التأكيد. إن كان البريد قد تأكد على جهاز آخر، استخدم استعادة كلمة المرور.</p>}
    <button type="button" disabled={busy} className="ui-button ui-button-secondary" onClick={refresh}>تحديث حالة البريد</button>
    {busy&&<p role="status">جارٍ التحقق...</p>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert" className="text-red-800">{error}</p>}
   </div>}
  </div>
 </section>
}

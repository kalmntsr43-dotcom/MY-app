import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {getActorBoundSupabaseClient,getSupabaseClient} from '../../supabaseClient'
import {AdminScreen} from './AdminScreen'

/** System administration does not require a merchant store membership.
 * The app-level entitlement gate and server admin RPC remain authoritative. */
export default function AdminRoute(props:{userId:string;onSignOut:()=>void}){
 return <VerifiedAdmin key={props.userId} {...props}/>
}
function VerifiedAdmin({userId,onSignOut}:{userId:string;onSignOut:()=>void}){
 const [allowed,setAllowed]=useState(false)
 const [loading,setLoading]=useState(true)
 const [revision,setRevision]=useState(0)
 useEffect(()=>{
  let active=true,checking=false,generation=0
  // Disconnect invalidates the pending verification and releases its slot.
  // A stale completion must not publish or release the new request's slot.
  const lock=()=>{++generation;checking=false;if(active){setAllowed(false);setLoading(false)}}
  async function verify(){
   if(!navigator.onLine){lock();return}
   if(checking)return
   checking=true
   const epoch=generation
   try{
    const client=await getActorBoundSupabaseClient(userId)
    const {data,error}=await client.rpc('is_current_user_app_admin')
    const {data:session,error:sessionError}=await getSupabaseClient().auth.getSession()
    if(active&&epoch===generation)setAllowed(!error&&!sessionError&&data===true&&session.session?.user.id===userId&&navigator.onLine)
   }catch{if(active&&epoch===generation)setAllowed(false)}
   finally{if(epoch===generation){checking=false;if(active)setLoading(false)}}
  }

  const visible=()=>{if(document.visibilityState==='visible')void verify()}
  const timer=window.setInterval(()=>void verify(),30000)
  window.addEventListener('online',verify);window.addEventListener('offline',lock);document.addEventListener('visibilitychange',visible)
  void verify()
  return()=>{active=false;window.clearInterval(timer);window.removeEventListener('online',verify);window.removeEventListener('offline',lock);document.removeEventListener('visibilitychange',visible)}
 },[userId,revision])
 return <div dir="rtl" className="market-admin-shell min-h-screen bg-slate-50 text-slate-900">
  <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white p-4">
   <strong>إدارة دفتر المحل الذكي</strong>
   <div className="flex flex-wrap gap-3"><Link to="/" className="ui-button ui-button-secondary">العودة للتطبيق</Link><button type="button" onClick={onSignOut} className="ui-button ui-button-secondary">تسجيل الخروج</button></div>
  </header>
  {loading?<p role="status" className="p-6 text-center">جارٍ التحقق من صلاحية الإدارة...</p>:allowed?<AdminScreen key={userId} userId={userId}/>:<div className="mx-auto mt-8 max-w-md rounded-xl border bg-white p-5 text-center"><h1 className="font-bold">إدارة النظام غير متاحة لهذا الحساب</h1><p className="mt-2 text-sm">تحتاج هذه الصفحة إلى صلاحية مسؤول نظام مؤكدة واتصال بالإنترنت، وليس إلى دور مالك المحل.</p><button type="button" className="ui-button ui-button-secondary mt-3" onClick={()=>{setLoading(true);setAllowed(false);setRevision(v=>v+1)}}>إعادة التحقق</button></div>}
 </div>
}

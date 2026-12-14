// Actual Auth email delivery and conversion. Local-only, no real emails or live credentials.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {createClient} from '@supabase/supabase-js'
assert.equal(process.env.API_URL,'http://127.0.0.1:54321')
const base='http://127.0.0.1:4175'
const mail='http://127.0.0.1:54324'
const email='stage7-trial-'+randomUUID()+'@example.test'
const password=randomUUID()+randomUUID()
const store=randomUUID()
const must=async promise=>{const {data,error}=await promise;if(error)throw error;return data}
const service=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
const {chromium}=await import(pathToFileURL(process.env.STAGE5_PLAYWRIGHT).href)
const browser=await chromium.launch({headless:true})
const contexts=[]
async function page(){const ctx=await browser.newContext({viewport:{width:1100,height:900}});contexts.push(ctx);const p=await ctx.newPage();p.setDefaultTimeout(35000);return p}
async function until(check,label){const end=Date.now()+45000;while(Date.now()<end){const result=await check();if(result)return result;await new Promise(r=>setTimeout(r,300))}throw new Error('Stage 7 conversion timeout: '+label)}
async function receivedLink(){
 const response=await fetch(mail+'/api/v1/messages')
 if(!response.ok)return null
 const data=await response.json()
 const item=data.messages?.find(m=>m.To?.some(t=>t.Address===email))
 if(!item)return null
 const msg=await (await fetch(mail+'/api/v1/message/'+encodeURIComponent(item.ID))).json()
 const raw=String(msg.HTML??'')+' '+String(msg.Text??'')
 const links=Array.from(raw.matchAll(/https?:\/\/[^\s"'<>]+/g),x=>x[0].replaceAll('&amp;','&'))
 return links.find(x=>{try{const u=new URL(x);return u.origin===process.env.API_URL&&u.pathname.endsWith('/verify')&&u.searchParams.has('token')}catch{return false}})??null
}
let phase='guest login',trialPage
const authResponses=[]
try{
 const p=await page()
 trialPage=p
 p.on('response',async response=>{
  const url=new URL(response.url())
  if(url.origin===process.env.API_URL&&url.pathname==='/auth/v1/user'){
   const item={method:response.request().method(),status:response.status()}
   if(!response.ok()){try{const body=await response.json();item.code=body.error_code??body.code??null}catch{/* status is sufficient */}}
   authResponses.push(item)
  }
 })
 await p.goto(base+'/tests/browser/stage5.html')
 await p.waitForFunction(()=>Boolean(window.stage5))
 const userId=await p.evaluate(()=>window.stage5.signInTrial())
 await p.evaluate(({store,key})=>window.stage5.link(store,key),{store,key:randomUUID()})
 await p.evaluate(id=>window.stage5.hydrate(id),store)
 const before=await must(service.from('account_access').select('user_id,trial_started_at,trial_days,subscription_until').eq('user_id',userId).single())
 assert.equal(before.trial_days,30)
 phase='request email binding'
 await p.goto(base+'/pos')
 await p.getByRole('button',{name:'تثبيت حساب التجربة وربط البريد',exact:true}).click()
 await p.getByLabel('البريد الإلكتروني لربط الحساب',{exact:true}).fill(email)
 await p.getByRole('button',{name:'إرسال تأكيد البريد',exact:true}).click()
 await p.getByText('تم طلب ربط البريد.',{exact:false}).waitFor()
 phase='verify actual mail'
 const link=await until(receivedLink,'local confirmation email')
 await p.goto(link)
 await p.waitForURL(url=>url.origin===base)
 phase='set password after confirmation'
 await p.getByRole('button',{name:'تثبيت حساب التجربة وربط البريد',exact:true}).waitFor()
 await p.getByRole('button',{name:'تثبيت حساب التجربة وربط البريد',exact:true}).click()
 await p.getByRole('button',{name:'تحديث حالة البريد',exact:true}).click()
 await p.getByLabel('كلمة مرور الحساب',{exact:true}).fill(password)
 await p.getByLabel('تأكيد كلمة مرور الحساب',{exact:true}).fill(password)
 await p.getByRole('button',{name:'حفظ كلمة مرور الحساب',exact:true}).click()
 await p.getByText('تم تثبيت حسابك الحالي.',{exact:false}).waitFor()
 phase='fresh device sign-in with original account'
 const fresh=await page()
 await fresh.goto(base+'/')
 await fresh.getByLabel('البريد الإلكتروني',{exact:true}).fill(email)
 await fresh.getByLabel('كلمة المرور',{exact:true}).fill(password)
 await fresh.getByRole('button',{name:'دخول إلى حسابي',exact:true}).click()
 await fresh.getByText('تجربتك المجانية فعّالة',{exact:false}).waitFor()
 await fresh.goto(base+'/pos')
 await fresh.getByRole('heading',{name:'البيع السريع',exact:true}).waitFor()
 const identity=await fresh.evaluate(async()=>{const {getSupabaseClient}=await import('/src/supabaseClient.ts');const {data,error}=await getSupabaseClient().auth.getUser();if(error)throw Error('lookup failed');return {id:data.user.id,anonymous:data.user.is_anonymous===true,confirmed:Boolean(data.user.email_confirmed_at)}})
 assert.deepEqual(identity,{id:userId,anonymous:false,confirmed:true})
 const after=await must(service.from('account_access').select('user_id,trial_started_at,trial_days,subscription_until').eq('user_id',userId).single())
 assert.deepEqual(after,before)
 const shops=await must(service.from('stores').select('id,owner_user_id').eq('owner_user_id',userId))
 assert.deepEqual(shops,[{id:store,owner_user_id:userId}])
 const local=await fresh.evaluate(async id=>{const {db}=await import('/src/data/db.ts');return db.stores.get(id)},store)
 assert.equal(local.id,store)
 console.log('PASS Stage 7: anonymous trial confirmed through real local email, password set, fresh device authenticates original UUID and preserved trial/store.')
 // SEC02-003: use real local GoTrue recovery links and two distinct users.
 // The links, passwords and JWTs are never printed or persisted as evidence.
 phase='SEC02 recovery account switch'
 const otherEmail='stage7-recovery-other-'+randomUUID()+'@example.test'
 const otherPassword=randomUUID()+randomUUID()
 const {user:other}=await must(service.auth.admin.createUser({email:otherEmail,password:otherPassword,email_confirm:true}))
 const openRecovery=async()=>{
  const recovery=await page()
  const link=await must(service.auth.admin.generateLink({type:'recovery',email,options:{redirectTo:base}}))
  const action=new URL(link.properties.action_link)
  assert.equal(action.origin,process.env.API_URL,'recovery must use disposable local Auth')
  assert.equal(action.pathname,'/auth/v1/verify')
  try{await recovery.goto(action.href);await recovery.waitForURL(url=>url.origin===base)}
  catch{throw new Error('Local recovery redirect did not complete; URL omitted.')}
  await recovery.getByRole('heading',{name:'تعيين كلمة مرور جديدة',exact:true}).waitFor()
  return recovery
 }
 const switched=await openRecovery()
 const discarded=randomUUID()+randomUUID()
 await switched.getByLabel('كلمة المرور الجديدة',{exact:true}).fill(discarded)
 await switched.getByLabel('تأكيد كلمة المرور',{exact:true}).fill(discarded)
 await switched.evaluate(async ({email,password})=>{
  const {getSupabaseClient}=await import('/src/supabaseClient.ts')
  const {error}=await getSupabaseClient().auth.signInWithPassword({email,password})
  if(error)throw Error('Synthetic account switch failed')
 },{email:otherEmail,password:otherPassword})
 await switched.getByRole('heading',{name:'تعيين كلمة مرور جديدة',exact:true}).waitFor({state:'detached'})
 assert.equal(await switched.getByRole('button',{name:'حفظ كلمة المرور',exact:true}).count(),0)
 const switchedId=await switched.evaluate(async()=>{
  const {getSupabaseClient}=await import('/src/supabaseClient.ts')
  const {data,error}=await getSupabaseClient().auth.getUser()
  if(error)throw Error('Synthetic identity lookup failed')
  return data.user.id
 })
 assert.equal(switchedId,other.id)
 const verifyPassword=async (address,secret,id)=>{
  const independent=createClient(process.env.API_URL,process.env.ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
  const {data,error}=await independent.auth.signInWithPassword({email:address,password:secret})
  assert.equal(error,null,'synthetic credentials must remain valid')
  assert.equal(data.user.id,id)
 }
 await verifyPassword(email,password,userId)
 await verifyPassword(otherEmail,otherPassword,other.id)
 phase='SEC02 real password recovery'
 const recovery=await openRecovery()
 const replacement=randomUUID()+randomUUID()
 await recovery.getByLabel('كلمة المرور الجديدة',{exact:true}).fill(replacement)
 await recovery.getByLabel('تأكيد كلمة المرور',{exact:true}).fill(replacement)
 await recovery.getByRole('button',{name:'حفظ كلمة المرور',exact:true}).click()
 await recovery.getByText('تم حفظ كلمة المرور. سجّل الخروج ثم ادخل بكلمة المرور الجديدة.',{exact:true}).waitFor()
 assert.equal(await recovery.locator('.workspace-shell').count(),0,'recovery stays locked until explicit sign out')
 await recovery.getByRole('button',{name:'تسجيل الخروج وإعادة الدخول',exact:true}).click()
 await recovery.getByRole('button',{name:'دخول إلى حسابي',exact:true}).waitFor()
 await verifyPassword(email,replacement,userId)
 await verifyPassword(otherEmail,otherPassword,other.id)
 assert.deepEqual(await must(service.from('account_access').select('user_id,trial_started_at,trial_days,subscription_until').eq('user_id',userId).single()),before)
 assert.deepEqual(await must(service.from('stores').select('id,owner_user_id').eq('owner_user_id',userId)),shops)
 console.log('PASS SEC02-003: real recovery links, account-switch invalidation, original actor password update and unchanged account/store identity.')

}catch(error){
 // Never print email contents, confirmation URLs, or passwords.
 console.error('Stage 7 conversion failed at: '+phase)
 if(trialPage){try{
  const alerts=await trialPage.locator('[aria-label="تثبيت حساب التجربة"] [role="alert"]').allTextContents()
  console.error('Stage 7 conversion diagnostic:',JSON.stringify({alerts,authResponses,guestPanel:await trialPage.getByRole('button',{name:'تثبيت حساب التجربة وربط البريد',exact:true}).count()}))
 }catch{console.error('Trial panel diagnostics unavailable')}}
 if(phase==='verify actual mail')throw new Error('Local email verification did not complete; confirmation URL omitted.')
 throw error
}finally{await Promise.all(contexts.map(c=>c.close()));await browser.close()}

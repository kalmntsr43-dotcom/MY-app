// Actual production bundle and real local Supabase. The same Edge handler
// runs in Node for this test; no hosted Edge deployment or production keys.
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { handleOfflineOwnerLease } from '../../supabase/functions/offline-owner-lease/handler.ts'
const url=process.env.API_URL
assert.equal(url,'http://127.0.0.1:54321')
assert.ok(process.env.ANON_KEY && process.env.SERVICE_ROLE_KEY)
const keys=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
const env={SUPABASE_URL:url,SUPABASE_ANON_KEY:process.env.ANON_KEY,OFFLINE_LEASE_PRIVATE_JWK:JSON.stringify(keys.privateKey.export({format:'jwk'})),OFFLINE_LEASE_AUDIENCE:url}
const publicKey=JSON.stringify(keys.publicKey.export({format:'jwk'}))
const scoped=(base,key,auth)=>createClient(base,key,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
const call=req=>handleOfflineOwnerLease(req,name=>env[name],scoped)
const clientOpts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
const admin=createClient(url,process.env.SERVICE_ROLE_KEY,clientOpts)
const email='stage5-cold-'+randomUUID()+'@example.test', password=randomUUID()+randomUUID(), store=randomUUID()
const {data:user,error:userError}=await admin.auth.admin.createUser({email,password,email_confirm:true})
if(userError)throw userError
const owner=createClient(url,process.env.ANON_KEY,clientOpts)
const {error:signInError}=await owner.auth.signInWithPassword({email,password})
if(signInError)throw signInError
const {error:linkError}=await owner.rpc('link_pending_store_for_current_user',{p_store_id:store,p_idempotency_key:randomUUID(),p_name:'Stage 5 cold start',p_activity:'mixed',p_prevent_negative_stock:true,p_protocol_version:1})
if(linkError)throw linkError
const dateKey=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Aden',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const {error:openError}=await owner.rpc('open_cash_account',{p_store_id:store,p_date_key:dateKey,p_opening_balance:1000,p_idempotency_key:randomUUID()})
if(openError)throw openError
const denied=await call(new Request(url+'/functions/v1/offline-owner-lease',{method:'POST',body:JSON.stringify({deviceId:randomUUID()})}))
assert.equal(denied.status,401)
const build=spawnSync('npm',['run','build'],{stdio:'inherit',env:{...process.env,VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:process.env.ANON_KEY,VITE_OFFLINE_LEASE_PUBLIC_JWK:publicKey}})
assert.equal(build.status,0,'production PWA build')
const preview=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4176','--strictPort'],{stdio:'inherit'})
const {chromium}=await import(pathToFileURL(process.env.STAGE5_PLAYWRIGHT).href)
let browser
try{
  const origin='http://127.0.0.1:4176'
  let ready=false
  for(let i=0;i<80;i++){try{ready=(await fetch(origin)).ok}catch{} if(ready)break;await new Promise(r=>setTimeout(r,250))}
  assert.equal(ready,true)
  browser=await chromium.launch({headless:true})
  const context=await browser.newContext({viewport:{width:390,height:844}})
  const page=await context.newPage()
  page.setDefaultTimeout(30000)
  const endpoint='**/functions/v1/offline-owner-lease'
  await context.route(endpoint,async route=>{
    const req=route.request()
    if(req.method()!=='POST'&&req.method()!=='OPTIONS'){await route.abort();return}
    const response=await call(new Request(req.url(),{method:req.method(),headers:await req.allHeaders(),...(req.method()==='POST'?{body:req.postData()??''}:{})}))
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()})
  })
  await page.goto(origin+'/cash')
  await page.locator('input[type=email]').waitFor()
  console.log('PERF10-PWA loginReadyMs='+await page.evaluate(()=>Math.round(performance.now())))
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button',{name:'دخول إلى حسابي'}).click()
  await page.locator('.workspace-shell').waitFor()
  await page.getByPlaceholder('أدخل المبلغ',{exact:true}).waitFor()
  const cacheKey='daftar-offline-owner-lease-v1'
  await page.waitForFunction(key=>!!localStorage.getItem(key),cacheKey)
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true))
  if(!await page.evaluate(()=>!!navigator.serviceWorker.controller))await page.reload()
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  await page.getByPlaceholder('أدخل المبلغ',{exact:true}).waitFor()
  // SEC02-001: an already-open authenticated owner session must also expire.
  // Advance only this isolated browser clock; do not change the host or DB clock.
  await context.setOffline(true)
  await page.locator('.workspace-shell').waitFor()
  await page.evaluate(()=>{const original=Date.now;Date.now=()=>original()+8*60*60*1000+1000;window.dispatchEvent(new Event('focus'))})
  await page.getByText('انتهت أو تعذرت صلاحية الجلسة المحلية.',{exact:false}).waitFor()
  assert.equal(await page.locator('.workspace-shell').count(),0,'expired live offline workspace must close')
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),cacheKey),null,'expired live session removes stale cold-start permission')
  await context.setOffline(false)
  await page.reload()
  await page.locator('.workspace-shell').waitFor()
  await page.waitForFunction(key=>!!localStorage.getItem(key),cacheKey)
  console.log('PASS SEC02-001: live offline owner workspace expires and requires fresh server verification.')
  const lease=await page.evaluate(key=>localStorage.getItem(key),cacheKey)
  assert.ok(lease)
  await context.setOffline(true)
  await page.reload()
  await page.getByText('عمل محلي بتصريح مؤقت',{exact:false}).waitFor()
  await page.getByPlaceholder('أدخل المبلغ',{exact:true}).waitFor()
  console.log('PERF10-PWA offlineCashReadyMs='+await page.evaluate(()=>Math.round(performance.now())))
  await page.getByPlaceholder('أدخل المبلغ',{exact:true}).fill('25')
  const category='offline-cold-'+randomUUID()
  await page.getByPlaceholder('مثلاً: كهرباء أو نقل').fill(category)
  await page.getByRole('button',{name:'تسجيل مصروف',exact:true}).click()
  await page.getByText('تم تسجيل المصروف',{exact:true}).waitFor()
  await page.reload()
  await page.getByText('عمل محلي بتصريح مؤقت',{exact:false}).waitFor()
  await page.getByText(category,{exact:true}).first().waitFor()
  const {count:before,error:beforeError}=await admin.from('expenses').select('id',{count:'exact',head:true}).eq('store_id',store)
  if(beforeError)throw beforeError
  assert.equal(before,0,'cold-start expense stays local until reconnect')
  // Modified cache must not open the workspace, even on the same browser.
  await page.evaluate(({key,value})=>{const parsed=JSON.parse(value);const parts=parsed.token.split('.');const text=parts[1];parsed.token=parts[0]+'.'+(text[0]==='a'?'b':'a')+text.slice(1);localStorage.setItem(key,JSON.stringify(parsed))},{key:cacheKey,value:lease})
  await page.reload()
  await page.getByText('تعذر التحقق من صلاحية الحساب',{exact:true}).waitFor()
  assert.equal(await page.locator('.workspace-shell').count(),0)
  // Return to online verification and then allow the durable expense to sync.
  await context.setOffline(false)
  await page.getByRole('button',{name:'إعادة المحاولة'}).click()
  await page.locator('.workspace-shell').waitFor()
  await page.waitForFunction(key=>!!localStorage.getItem(key),cacheKey)
  let committed=false
  for(let i=0;i<100;i++){
    const {data,error}=await admin.from('expenses').select('amount').eq('store_id',store)
    if(error)throw error
    if(data.length){assert.equal(data.length,1);assert.equal(data[0].amount,25);committed=true;break}
    await new Promise(r=>setTimeout(r,300))
  }
  assert.equal(committed,true)
  // A confirmed business operation is deliberately retained until the user
  // acknowledges its local outcome. Cloud acknowledgement is independent.
  const acknowledge=page.getByRole('button',{name:'تأكيد استلام النتيجة',exact:true})
  await acknowledge.waitFor()
  await acknowledge.click()
  await acknowledge.waitFor({state:'detached'})
  // Wait for the local worker's acknowledgement, not just the server commit.
  const readQuiescent=()=>page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('daftar-al-mahall-v2')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const transaction=db.transaction(['syncOutbox','operationIntents'],'readonly')
      const events=transaction.objectStore('syncOutbox').count()
      const intents=transaction.objectStore('operationIntents').count()
      transaction.oncomplete=()=>{db.close();resolve(events.result===0&&intents.result===0)}
      transaction.onerror=()=>{db.close();reject(transaction.error)}
    }
  }))
  let quiescent=false
  for(let i=0;i<100;i++){quiescent=await readQuiescent();if(quiescent)break;await new Promise(r=>setTimeout(r,200))}
  assert.equal(quiescent,true,'local operations must be durably acknowledged before export')
  await page.goto(origin+'/settings')
  await page.locator('.workspace-shell').waitFor()
  await page.getByRole('navigation',{name:'أقسام الإعدادات'}).getByRole('button',{name:'النسخ والاستيراد',exact:true}).click()
  const downloadOrError=async button=>{
    const result=Promise.race([
      page.waitForEvent('download').then(download=>({download})),
      page.getByRole('alert').filter({hasText:/./}).waitFor().then(async()=>({error:await page.getByRole('alert').filter({hasText:/./}).last().innerText()})),
    ])
    await page.getByRole('button',{name:button,exact:true}).click()
    const value=await result
    if(value.error)throw new Error('Stage5 archive export: '+value.error)
    return value.download
  }
  const portable=await downloadOrError('تصدير نسخة النقل')
  const portablePath=await portable.path()
  assert.ok(portablePath)
  const portableSection=page.locator('section').filter({has:page.getByRole('heading',{name:'نقل البيانات إلى جهاز آخر',exact:true})})
  await portableSection.locator('input[type=file]').setInputFiles({name:'portable.json',mimeType:'application/json',buffer:await (await import('node:fs/promises')).readFile(portablePath)})
  await page.getByRole('button',{name:'مقارنة بالمحل السحابي الحالي دون استيراد',exact:true}).click()
  await page.getByText('تقرير الفحص — الربط ما زال متوقفاً',{exact:true}).waitFor()
  const {count:afterComparison,error:comparisonError}=await admin.from('expenses').select('id',{count:'exact',head:true}).eq('store_id',store)
  if(comparisonError)throw comparisonError
  assert.equal(afterComparison,1)
  await page.getByRole('button',{name:'تسجيل حالة مراجعة سحابية دون دمج',exact:true}).click()
  const receiptText=page.getByText('حالة المراجعة:',{exact:false})
  await receiptText.waitFor()
  const firstReceipt=await receiptText.innerText()
  assert.match(firstReceipt,/موقوفة بانتظار التسوية/)
  await page.getByRole('button',{name:'تسجيل حالة مراجعة سحابية دون دمج',exact:true}).click()
  await page.getByRole('button',{name:'تسجيل حالة مراجعة سحابية دون دمج',exact:true}).waitFor()
  assert.equal(await receiptText.innerText(),firstReceipt)
  console.log('PASS Stage 5: portable archive diagnostic and immutable owner-scoped review receipt against actual owned cloud snapshot; HOLD and no business mutations.')

  const recovery=await downloadOrError('تصدير النسخة الاحتياطية')
  const recoveryPath=await recovery.path()
  assert.ok(recoveryPath)
  const recoveryBytes=await (await import('node:fs/promises')).readFile(recoveryPath)
  // Simulate loss of only the business database, not this browser's durable identity.
  await page.goto(origin+'/favicon.svg')
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.deleteDatabase('daftar-al-mahall-v2')
    request.onsuccess=()=>resolve(true)
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>reject(new Error('business database deletion blocked in isolated test'))
  }))
  let hydrationRequests=0
  const snapshotRoute='**/rest/v1/rpc/begin_store_snapshot'
  await context.route(snapshotRoute,route=>{hydrationRequests++;return route.continue()})
  await page.goto(origin+'/review-legacy')
  await page.getByRole('heading',{name:'مراجعة نسخة جهاز قديم',exact:true}).waitFor()
  assert.equal(await page.locator('.workspace-shell').count(),0)
  assert.equal(hydrationRequests,0,'legacy review entry never automatically hydrates')
  await page.locator('input[type=file]').setInputFiles({name:'portable.json',mimeType:'application/json',buffer:await (await import('node:fs/promises')).readFile(portablePath)})
  await page.getByRole('button',{name:'فحص النسخة دون استيراد',exact:true}).click()
  await page.getByRole('heading',{name:'تقرير الفحص — الربط ما زال متوقفاً',exact:true}).waitFor()
  assert.equal(hydrationRequests,1,'only explicit comparison requests a cloud snapshot')
  assert.equal(await page.locator('.workspace-shell').count(),0)
  await page.getByRole('button',{name:'تسجيل حالة مراجعة سحابية دون دمج',exact:true}).click()
  const preHydrationReceipt=page.getByText('حالة المراجعة:',{exact:false})
  await preHydrationReceipt.waitFor()
  const originalId=firstReceipt.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0]
  assert.ok(originalId)
  assert.ok((await preHydrationReceipt.innerText()).includes(originalId),'same archive/revision must resolve same case after reload')
  console.log('PASS Stage 5: independent legacy review before hydration; no workspace opened and original HOLD receipt recovered.')
  const reviewReads=hydrationRequests
  await page.goto(origin+'/recover-device')
  await page.getByRole('heading',{name:'استعادة بيانات الجهاز نفسه',exact:true}).waitFor()
  assert.equal(hydrationRequests,reviewReads,'recovery entry must not start hydration')
  await page.locator('input[type=file]').setInputFiles({name:'recovery.json',mimeType:'application/json',buffer:recoveryBytes})
  await page.getByText('معاينة النسخة',{exact:true}).waitFor()
  await page.getByRole('checkbox').check()
  await page.getByRole('button',{name:'تأكيد الاستعادة',exact:true}).click()
  await page.getByText('تمت استعادة',{exact:false}).waitFor()
  assert.equal(hydrationRequests,reviewReads,'restoration must preserve its original cursor, without cloud download')
  await page.goto(origin+'/cash')
  await page.locator('.workspace-shell').waitFor()
  await page.getByText(category,{exact:true}).first().waitFor()
  assert.equal(hydrationRequests,reviewReads,'restored linked store needs no fresh snapshot')
  await context.unroute(snapshotRoute)
  await page.waitForFunction(key=>!!localStorage.getItem(key),cacheKey)
  console.log('PASS Stage 5: same-device archive restored before cloud hydration after isolated business database loss; original expense and identity preserved.')
  await context.setOffline(true)
  await page.reload()
  await page.getByText('عمل محلي بتصريح مؤقت',{exact:false}).waitFor()
  const {error:blockError}=await admin.from('account_access').update({status:'blocked'}).eq('user_id',user.user.id)
  if(blockError)throw blockError
  await context.setOffline(false)
  await page.getByText('تم إيقاف الحساب',{exact:true}).waitFor()
  assert.equal(await page.locator('.workspace-shell').count(),0)
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),cacheKey),null)
  console.log('PASS Stage 5: production PWA offline cold start, signed owner permission, local expense survives reload, tampering denied, reconnect uploads once, server block closes workspace and clears lease.')
}finally{if(browser)await browser.close();preview.kill()}

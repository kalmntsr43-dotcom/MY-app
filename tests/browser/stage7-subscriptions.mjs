// Real browser and authenticated accounts, isolated Supabase ONLY.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {createClient} from '@supabase/supabase-js'
assert.equal(process.env.API_URL,'http://127.0.0.1:54321')
assert.ok(process.env.SERVICE_ROLE_KEY&&process.env.ANON_KEY)
const db='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const base='http://127.0.0.1:4175'
const options={auth:{persistSession:false,autoRefreshToken:false}}
const service=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,options)
const must=async promise=>{const {data,error}=await promise;if(error)throw error;return data}
const sql=query=>execFileSync('psql',['-X',db,'-v','ON_ERROR_STOP=1','-qAt','-c',query],{encoding:'utf8'}).trim()
async function account(prefix){
 const email=prefix+'-'+randomUUID()+'@example.test',password=randomUUID()+randomUUID()
 const {user}=await must(service.auth.admin.createUser({email,password,email_confirm:true}))
 const client=createClient(process.env.API_URL,process.env.ANON_KEY,options)
 await must(client.auth.signInWithPassword({email,password}))
 return {id:user.id,email,password,client}
}
const administrator=await account('stage7-admin')
const merchant=await account('stage7-merchant')
const merchantStore=randomUUID()
sql("insert into public.app_admins(user_id) values('"+administrator.id+"')")
const {chromium}=await import(pathToFileURL(process.env.STAGE5_PLAYWRIGHT).href)
const browser=await chromium.launch({headless:true})
const contexts=[]
async function device(){
 const context=await browser.newContext({viewport:{width:1200,height:900}})
 contexts.push(context)
 const page=await context.newPage();page.setDefaultTimeout(35000);return page
}
async function prepare(page,user,store){
 await page.goto(base+'/tests/browser/stage5.html')
 await page.waitForFunction(()=>Boolean(window.stage5))
 await page.evaluate(({email,password})=>window.stage5.signIn(email,password),{email:user.email,password:user.password})
 await page.evaluate(({store,key})=>window.stage5.link(store,key),{store,key:randomUUID()})
 await page.evaluate(id=>window.stage5.hydrate(id),store)
}
async function access(user){return (await must(user.client.rpc('get_my_account_access')))[0]}
async function issue(page,days){
 const label=days===30?'اشتراك شهري':'اشتراك سنوي'
 await page.getByRole('button',{name:new RegExp(label)}).click()
 await page.getByRole('button',{name:'إنشاء كود',exact:true}).click()
 const box=page.locator('section').filter({has:page.getByRole('heading',{name:'إنشاء كود تفعيل',exact:true})})
 await box.locator('input[readonly]').waitFor()
 const code=await box.locator('input[readonly]').inputValue()
 assert.equal(code.length,24)
 return code
}
async function until(check,label){
 const end=Date.now()+45000
 while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,300))}
 throw new Error('Stage 7 timeout: '+label)
}
let step='setup'
try{
 const adminPage=await device(),merchantPage=await device()
 await adminPage.goto(base+'/tests/browser/stage5.html')
 await adminPage.waitForFunction(()=>Boolean(window.stage5))
 await adminPage.evaluate(({email,password})=>window.stage5.signIn(email,password),{email:administrator.email,password:administrator.password})
 assert.equal((await must(service.from('stores').select('id').eq('owner_user_id',administrator.id))).length,0)
 await prepare(merchantPage,merchant,merchantStore)
 assert.equal((await access(merchant)).access_mode,'trial')
 assert.equal((await access(merchant)).trial_days,30)
 await merchantPage.goto(base+'/admin')
 await merchantPage.getByRole('heading',{name:'إدارة النظام غير متاحة لهذا الحساب',exact:true}).waitFor()
 assert.equal(await merchantPage.getByRole('heading',{name:'إدارة حسابات التطبيق',exact:true}).count(),0)
 step='issue monthly and annual through real admin interface'
 // SEC02-002: the old RPC must not consume the new connection's verification slot.
 const adminRpc='**/rest/v1/rpc/is_current_user_app_admin'
 let releaseStale, firstRequest
 const staleReply=new Promise(resolve=>{releaseStale=resolve})
 const started=new Promise(resolve=>{firstRequest=resolve})
 let checks=0
 await adminPage.route(adminRpc,async route=>{
  if(++checks!==1){await route.continue();return}
  firstRequest()
  await staleReply
  await route.fulfill({status:200,contentType:'application/json',body:'false'}).catch(()=>{})
 })
 try{
  await adminPage.goto(base+'/admin')
  await Promise.race([started,new Promise((_,reject)=>setTimeout(()=>reject(new Error('SEC02 admin check not started')),10000))])
  await adminPage.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'))})
  await adminPage.getByRole('heading',{name:'إدارة النظام غير متاحة لهذا الحساب',exact:true}).waitFor()
  await adminPage.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:true});window.dispatchEvent(new Event('online'))})
  await adminPage.getByRole('heading',{name:'إدارة حسابات التطبيق',exact:true}).waitFor({timeout:8000})
  assert.ok(checks>=2,'reconnection immediately starts a new admin check')
 }finally{
  releaseStale()
  await adminPage.evaluate(()=>{delete navigator.onLine})
  await adminPage.unroute(adminRpc)
 }
 await adminPage.getByRole('heading',{name:'إدارة حسابات التطبيق',exact:true}).waitFor()
 console.log('PASS SEC02-002: administrator verification resumes immediately after reconnect.')
 const monthly=await issue(adminPage,30)
 const annual=await issue(adminPage,365)
 const spare=await issue(adminPage,30)
 const codes=await must(administrator.client.rpc('admin_list_activation_codes',{p_limit:50,p_offset:0}))
 const spareId=sql("select id from public.activation_codes where code_hash=extensions.crypt('"+spare+"',code_hash)")
 assert.ok(codes.some(row=>row.id===spareId&&row.duration_days===30))
 step='disable spare code'
 const row=adminPage.locator('tr').filter({hasText:spareId})
 await row.waitFor()
 adminPage.once('dialog',dialog=>dialog.accept())
 await row.getByRole('button',{name:'تعطيل',exact:true}).click()
 await until(async()=> (await must(administrator.client.rpc('admin_list_activation_codes',{p_limit:100,p_offset:0}))).some(row=>row.id===spareId&&row.is_active===false),'disable committed')
 step='expired account renewal'
 sql("update public.account_access set trial_started_at=now()-interval '40 days' where user_id='"+merchant.id+"'")
 await merchantPage.goto(base+'/pos')
 await merchantPage.getByRole('heading',{name:'انتهت فترة التجربة أو الاشتراك',exact:true}).waitFor()
 assert.equal((await access(merchant)).is_allowed,false)
 await merchantPage.getByLabel('كود التفعيل',{exact:true}).fill(spare)
 await merchantPage.getByRole('button',{name:'تفعيل الاشتراك',exact:true}).click()
 await merchantPage.getByText('كود التفعيل غير صحيح أو منتهي أو استُنفدت مرات استخدامه.',{exact:true}).waitFor()
 assert.equal((await access(merchant)).is_allowed,false)
 await merchantPage.getByLabel('كود التفعيل',{exact:true}).fill(monthly)
 await merchantPage.getByRole('button',{name:'تفعيل الاشتراك',exact:true}).click()
 await merchantPage.getByRole('heading',{name:'البيع السريع',exact:true}).waitFor()
 const paid=await access(merchant)
 assert.equal(paid.access_mode,'subscription')
 assert.equal(paid.remaining_days,30)
 step='annual renewal stacks time'
 await merchantPage.getByRole('button',{name:'لدي كود تفعيل أو أريد تمديد الاشتراك',exact:true}).click()
 await merchantPage.getByLabel('كود التفعيل',{exact:true}).fill(annual)
 await merchantPage.getByRole('button',{name:'تفعيل / تمديد',exact:true}).click()
 await until(async()=> (await access(merchant)).remaining_days===395,'annual renewal')
 const renewed=await access(merchant)
 assert.equal(Date.parse(renewed.subscription_until)-Date.parse(paid.subscription_until),365*86400000)
 step='block and unblock through real admin interface'
 await adminPage.getByRole('button',{name:'تحديث القائمة',exact:true}).click()
 const accountRow=adminPage.locator('article').filter({hasText:merchant.email})
 await accountRow.getByRole('button',{name:'إيقاف الحساب',exact:true}).waitFor()
 adminPage.once('dialog',dialog=>dialog.accept())
 await accountRow.getByRole('button',{name:'إيقاف الحساب',exact:true}).click()
 await until(async()=> (await access(merchant)).status==='blocked','account blocked')
 await merchantPage.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
 await merchantPage.getByRole('heading',{name:'تم إيقاف الحساب',exact:true}).waitFor()
 assert.equal((await access(merchant)).subscription_until,renewed.subscription_until)
 adminPage.once('dialog',dialog=>dialog.accept())
 await accountRow.getByRole('button',{name:'رفع الإيقاف',exact:true}).click()
 await until(async()=> (await access(merchant)).status==='active','account unblocked')
 await merchantPage.getByRole('button',{name:'تحديث حالة الاشتراك',exact:true}).click()
 await merchantPage.getByRole('heading',{name:'البيع السريع',exact:true}).waitFor()
 const local=await merchantPage.evaluate(async id=>{const {db}=await import('/src/data/db.ts');return db.stores.get(id)},merchantStore)
 assert.equal(local.id,merchantStore)
 assert.equal((await access(merchant)).subscription_until,renewed.subscription_until)
 const events=await must(administrator.client.rpc('admin_list_subscription_events',{p_limit:100}))
 assert.ok(events.some(row=>row.action==='code_disabled'&&row.activation_code_id===spareId))
 assert.ok(events.filter(row=>row.action==='code_redeemed'&&row.target_user_id===merchant.id).length===2)
 assert.ok(events.filter(row=>row.action==='account_status_changed'&&row.target_user_id===merchant.id).length===2)
 console.log('PASS Stage 7: real monthly/annual code issuance, disabled-code refusal, expired trial renewal, annual stacking, live account block/unblock, preserved shop and audit.')
}catch(error){
 // Do not print form contents, generated codes or credentials.
 console.error('Stage 7 failed at: '+step)
 throw error
}finally{
 await Promise.all(contexts.map(c=>c.close()))
 await browser.close()
}

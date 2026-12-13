// Actual application in disposable Supabase only; never production.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {createClient} from '@supabase/supabase-js'
assert.equal(process.env.API_URL,'http://127.0.0.1:54321')
assert.ok(process.env.SERVICE_ROLE_KEY&&process.env.ANON_KEY)
const base='http://127.0.0.1:4175'
const authOptions={auth:{persistSession:false,autoRefreshToken:false}}
const admin=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,authOptions)
const must=async promise=>{
  const {data,error}=await promise
  if(error)throw error
  return data
}
async function account(prefix){
  const email=prefix+'-'+randomUUID()+'@example.test',password=randomUUID()+randomUUID()
  const {user}=await must(admin.auth.admin.createUser({email,password,email_confirm:true}))
  const client=createClient(process.env.API_URL,process.env.ANON_KEY,authOptions)
  await must(client.auth.signInWithPassword({email,password}))
  return {id:user.id,email,password,client}
}
const owner=await account('stage6-owner')
const cashier=await account('stage6-cashier')
const second=await account('stage6-second')
const store=randomUUID()
const {chromium}=await import(pathToFileURL(process.env.STAGE5_PLAYWRIGHT).href)
const browser=await chromium.launch({headless:true})
const contexts=[]
let staffPage
async function device(){
  const context=await browser.newContext({viewport:{width:1000,height:850}})
  contexts.push(context)
  const page=await context.newPage()
  page.setDefaultTimeout(35000)
  return page
}
async function signIn(page,user){
  await page.goto(base+'/tests/browser/stage5.html')
  await page.waitForFunction(()=>Boolean(window.stage5))
  await page.evaluate(({email,password})=>window.stage5.signIn(email,password),{email:user.email,password:user.password})
}
async function snapshotState(page){
  return page.evaluate(async id=>{
    const {db}=await import('/src/data/db.ts')
    return {name:db.name,store:await db.stores.get(id),suppliers:await db.suppliers.where('storeId').equals(id).count(),outbox:await db.syncOutbox.where('storeId').equals(id).toArray(),products:await db.products.where('storeId').equals(id).toArray(),sales:await db.sales.where('storeId').equals(id).count()}
  },store)
}
async function until(check,description){
  const deadline=Date.now()+45000
  while(Date.now()<deadline){if(await check())return;await new Promise(r=>setTimeout(r,300))}
  throw new Error('Stage 6 timeout: '+description)
}
async function openInvitedApp(page,user){
  await signIn(page,user)
  await page.goto(base+'/')
  await page.getByRole('button',{name:'قبول الدعوة',exact:true}).waitFor()
  await page.getByRole('button',{name:'قبول الدعوة',exact:true}).click()
  try {
    await until(async()=>await must(user.client.rpc('current_store_role',{p_store_id:store}))==='cashier','accepted membership visible to invited user')
    await page.getByRole('heading',{name:'البيع السريع',exact:true}).waitFor({timeout:45000})
  } catch(error) {
    // Only synthetic fixture data. Do not log credentials or authorization headers.
    console.error('Stage 6 acceptance diagnostic:',JSON.stringify({url:page.url(),body:(await page.locator('body').innerText()).slice(0,2000),role:await must(user.client.rpc('current_store_role',{p_store_id:store}))}))
    throw error
  }
}
try{
  const ownerPage=await device()
  await signIn(ownerPage,owner)
  await ownerPage.evaluate(({store,key})=>window.stage5.link(store,key),{store,key:randomUUID()})
  await ownerPage.evaluate(id=>window.stage5.hydrate(id),store)
  await ownerPage.evaluate(({store,key})=>window.stage5.open(store,key),{store,key:randomUUID()})
  await ownerPage.evaluate(id=>window.stage5.sync(id),store)
  const product=await ownerPage.evaluate(id=>window.stage5.product(id),store)
  await ownerPage.evaluate(id=>window.stage5.sync(id),store)
  await ownerPage.evaluate(({store,id,key})=>window.stage5.purchase(store,id,key),{store,id:product.id,key:randomUUID()})
  await ownerPage.evaluate(id=>window.stage5.sync(id),store)
  await ownerPage.evaluate(id=>window.stage5.customer(id,'Stage 6 customer'),store)
  await ownerPage.evaluate(id=>window.stage5.sync(id),store)
  await must(admin.from('suppliers').insert({id:randomUUID(),store_id:store,name:'Private Stage 6 supplier'}))
  for(const staff of [cashier,second]){
    const invitation=await must(owner.client.rpc('create_staff_invitation',{p_store_id:store,p_user_id:staff.id,p_role:'cashier'}))
    assert.equal(invitation.status,'invited')
    assert.equal(await must(staff.client.rpc('current_store_role',{p_store_id:store})),null)
  }

  const page=await device()
  staffPage=page
  await openInvitedApp(page,cashier)
  const first=await snapshotState(page)
  assert.equal(first.store.cacheAccess.userId,cashier.id)
  assert.equal(first.store.role,'cashier')
  assert.equal(await page.locator('.workspace-header a[href="/settings"]').count(),0,'Cashier must not be offered inaccessible settings')
  assert.equal(first.suppliers,0)
  assert.equal(first.products[0].lastKnownCost,0)
  assert.ok(first.name.includes(cashier.id))
  assert.equal((await must(cashier.client.from('suppliers').select('id').eq('store_id',store))).length,0)
  await page.goto(base+'/reports')
  await page.waitForURL('**/pos')
  await page.getByRole('heading',{name:'البيع السريع',exact:true}).waitFor()
  await page.getByRole('button',{name:'إضافة Stage 5 catalog إلى السلة',exact:true}).click()
  const paymentDialog=page.getByRole('dialog',{name:'إتمام البيع',exact:true})
  assert.equal(await paymentDialog.count(),0,'Cashier payment must remain hidden while selecting items')
  await page.getByRole('button',{name:'إتمام البيع',exact:true}).click()
  await paymentDialog.waitFor()
  assert.equal((await snapshotState(page)).sales,0,'Opening payment does not commit a cashier sale')
  await paymentDialog.getByRole('button',{name:'نقداً',exact:true}).click()
  await paymentDialog.getByRole('button',{name:'إتمام البيع وحفظ الفاتورة',exact:true}).click()
  await until(async()=> (await snapshotState(page)).sales===1,'cashier local sale committed')
  await page.getByRole('button',{name:'طباعة / حفظ PDF',exact:true}).waitFor()
  const pending=await snapshotState(page)
  assert.equal(pending.sales,1)
  if(pending.outbox.length)assert.deepEqual(pending.outbox[0].actorScope,{userId:cashier.id,role:'cashier'})
  await page.reload()
  await page.getByRole('heading',{name:'البيع السريع',exact:true}).waitFor()
  await until(async()=>{
    const rows=await must(admin.from('sales').select('id,created_by').eq('store_id',store))
    return rows.length===1&&rows[0].created_by===cashier.id
  },'cashier sale committed once with correct actor')
  await page.goto(base+'/debts')
  await page.getByRole('heading',{name:'العملاء والديون',exact:true}).waitFor()
  assert.equal(await page.getByText('تسجيل مورد جديد',{exact:true}).count(),0)
  assert.equal(await page.locator('option[value="supplier"]').count(),0)
  console.log('PASS Stage 6: explicit invite acceptance, cashier redacted local cache, owner data denied, direct report URL blocked, genuine cashier sale under cashier identity, customer-only debt screen.')

  // A second registered identity signs in on exactly the same browser/device.
  await openInvitedApp(page,second)
  const next=await snapshotState(page)
  assert.equal(next.store.cacheAccess.userId,second.id)
  assert.notEqual(next.name,first.name)
  assert.equal(next.outbox.length,0)
  assert.equal(next.suppliers,0)
  const databases=await page.evaluate(()=>indexedDB.databases())
  assert.ok(databases.some(row=>row.name===first.name),'original actor database retained')
  assert.ok(databases.some(row=>row.name===next.name),'second actor has separate database')

  const [membership]=await must(owner.client.from('store_memberships').select('id,updated_at').eq('store_id',store).eq('user_id',second.id))
  await must(owner.client.rpc('update_staff_membership',{p_store_id:store,p_membership_id:membership.id,p_expected_updated_at:membership.updated_at,p_role:'manager',p_status:'active'}))
  await page.goto(base+'/reports')
  await page.getByRole('heading',{name:/تقارير/}).first().waitFor({timeout:45000})
  const upgraded=await snapshotState(page)
  assert.equal(upgraded.store.role,'manager')
  assert.equal(await page.locator('.workspace-header a[href="/settings"]').count(),0,'Manager must not be offered inaccessible settings')
  assert.equal(upgraded.store.cacheAccess.userId,second.id)
  assert.notEqual(upgraded.name,next.name)
  assert.equal(upgraded.suppliers,1)
  assert.equal(upgraded.outbox.length,0)
  const [current]=await must(owner.client.from('store_memberships').select('id,updated_at').eq('store_id',store).eq('user_id',second.id))
  await must(owner.client.rpc('update_staff_membership',{p_store_id:store,p_membership_id:current.id,p_expected_updated_at:current.updated_at,p_role:'manager',p_status:'suspended'}))
  await page.reload()
  await page.getByText('لا توجد عضوية نشطة تتيح فتح محل لهذا الحساب.',{exact:false}).waitFor({timeout:45000})
  assert.equal(await must(second.client.rpc('current_store_role',{p_store_id:store})),null)
  console.log('PASS Stage 6: same device changes actor without sharing outbox; role changes create a fresh scoped database; suspended association cannot create a new local store.')
}catch(error){
  if(staffPage){
    try{
      const state=await snapshotState(staffPage)
      console.error('Stage 6 scenario diagnostic:',JSON.stringify({url:staffPage.url(),body:(await staffPage.locator('body').innerText()).slice(0,3500),database:state.name,localRole:state.store?.role,sales:state.sales,outbox:state.outbox.map(({eventType,status,lastError,attempts})=>({eventType,status,lastError,attempts}))}))
    }catch{console.error('Stage 6 diagnostic state could not be read')}
  }
  throw error
}finally{
  await Promise.all(contexts.map(c=>c.close()))
  await browser.close()
}

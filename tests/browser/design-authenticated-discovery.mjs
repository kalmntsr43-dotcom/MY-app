// Actual App sign-in -> first-run wizard -> local workspace. Disposable local Supabase only.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {measureContrast,reportContrast} from './visual-contrast.mjs'
import {pathToFileURL} from 'node:url'
import {createClient} from '@supabase/supabase-js'
assert.equal(process.env.API_URL,'http://127.0.0.1:54321')
assert.ok(process.env.SERVICE_ROLE_KEY && process.env.ANON_KEY)
const base='http://127.0.0.1:4175'
const service=createClient(process.env.API_URL,process.env.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
const must=async promise=>{const {data,error}=await promise;if(error)throw error;return data}
const {chromium}=await import(pathToFileURL(process.env.STAGE5_PLAYWRIGHT).href)
const browser=await chromium.launch({headless:true})
const contexts=[]
let phase='initialization', testedActivity='none'
try{
  for(const [width,height,activity,activityLabel,heading,amount=1234] of [
    [390,844,'grocery','بقالة وسوبرماركت','لنجهّز محلك في خطوات بسيطة'],
    [768,1024,'restaurant','مطعم','لنجهّز مطعمك في خطوات بسيطة'],
    [390,844,'pharmacy','صيدلية','لنجهّز محلك في خطوات بسيطة'],
    [390,844,'electronics','إلكترونيات وجوالات','لنجهّز محلك في خطوات بسيطة'],
    [768,1024,'clothing','ملابس وأحذية','لنجهّز محلك في خطوات بسيطة'],
    [390,844,'perfume','عطور وتجميل','لنجهّز محلك في خطوات بسيطة'],
    [768,1024,'household','أدوات منزلية','لنجهّز محلك في خطوات بسيطة'],
    [390,844,'wholesale','جملة وتجزئة','لنجهّز محلك في خطوات بسيطة'],
    [320,740,'grocery','بقالة وسوبرماركت','لنجهّز محلك في خطوات بسيطة',0],
    [1440,900,'grocery','بقالة وسوبرماركت','لنجهّز محلك في خطوات بسيطة'],
    [768,1024,'mixed','نشاط متنوع','لنجهّز محلك في خطوات بسيطة'],
  ]){
    testedActivity=activity
    phase='create disposable confirmed account'
    const email='design-discovery-'+randomUUID()+'@example.test'
    const password=randomUUID()+randomUUID()
    const {user}=await must(service.auth.admin.createUser({email,password,email_confirm:true}))
    assert.equal((await must(service.from('stores').select('id').eq('owner_user_id',user.id))).length,0)
    const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block'})
    contexts.push(context)
    await context.route('**/*',route=>{
      const origin=new URL(route.request().url()).origin
      return [base,process.env.API_URL].includes(origin)?route.continue():route.abort()
    })
    const page=await context.newPage()
    page.setDefaultTimeout(45000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    phase='sign in through actual App'
    await page.goto(base+'/')
    await page.getByRole('heading',{name:'تسجيل الدخول',exact:true}).waitFor()
    await page.locator('input[autocomplete="email"]').fill(email)
    await page.locator('input[autocomplete="current-password"]').fill(password)
    await page.getByRole('button',{name:'دخول إلى حسابي',exact:true}).click()
    const wizard=page.locator('.page-onboarding')
    await wizard.waitFor()
    assert.equal(await wizard.locator('fieldset button').count(),9,'Keep all existing activities alongside pharmacy')
    phase='choose activity and save real setup'
    await wizard.locator('fieldset button').filter({hasText:new RegExp('^'+activityLabel)}).click()
    await wizard.getByRole('heading',{name:heading,exact:true}).waitFor()
    await wizard.getByRole('button',{name:'متابعة إلى بيانات المحل',exact:true}).click()
    const name='متجر اكتشاف '+activity+' '+randomUUID().slice(0,8)
    await wizard.getByLabel(activity==='pharmacy'?'اسم الصيدلية':activity==='restaurant'?'اسم المطعم':'اسم المحل',{exact:true}).fill(name)
    await wizard.getByLabel('رصيد الصندوق عند البداية (ر.ي)',{exact:false}).fill(amount===0?'٠':'١٢٣٤')
    await wizard.getByRole('button',{name:'مراجعة البيانات',exact:true}).click()
    await wizard.getByRole('heading',{name:'راجع معلوماتك قبل الحفظ',exact:true}).waitFor()
    const save=wizard.getByRole('button',{name:'حفظ المحل والدخول',exact:true})
    await save.evaluate(button=>{button.click();button.click()})
    await page.locator('.workspace-shell').waitFor()
    phase='verify existing home actions'
    const dashboard=page.locator('.dashboard-page')
    assert.equal(await page.locator('.workspace-header a[href="/settings"]').count(),1,'Owner retains settings shortcut')
    if(activity==='pharmacy'){
      await page.locator('.ph-hero').waitFor()
      const paths=await page.locator('.ph-actions a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href')))
      assert.deepEqual(paths,['/products','/purchases','/inventory?filter=30','/inventory','/debts','/reports','/returns','/cash'])
      assert.equal(await page.locator('.ph-home-sale').getAttribute('href'),'/pos')
      assert.equal(await page.locator('.ph-home-metrics a').count(),4)
    }else{
      await dashboard.getByRole('heading',{name,exact:true}).waitFor()
      const hrefs=await dashboard.locator('.daily-gateway a[data-operation]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')))
      assert.deepEqual(hrefs,activity==='restaurant'?['/pos','/debts#opening-debt','/debts#collect-payment','/purchases#purchase-items','/cash#record-expense','/returns#record-return','/reports','/products','/inventory','/pos?view=kitchen','/pos?view=menu','/cash#close-day']:['/pos','/debts#opening-debt','/debts#collect-payment','/purchases#purchase-items','/cash#record-expense','/returns#record-return','/reports','/products','/inventory','/pos?payment=credit','/cash#close-day'])
      assert.deepEqual(await dashboard.locator('.home-management-primary a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),['/products','/inventory','/employees','/settings'])
      assert.equal(await dashboard.locator('[data-activity-label]').innerText(),activityLabel)
    }
    if(activity==='grocery'){
      phase='verified account access in settings'
      await page.locator('.workspace-header a[href="/settings"]').click()
      await page.getByRole('navigation',{name:'أقسام الإعدادات'}).getByRole('button',{name:'الحساب والأمان',exact:true}).click()
      await page.locator('#account-settings').getByText('تجربة مجانية',{exact:true}).waitFor()
      await page.locator('#account-settings').getByText('الأيام المتبقية عند التحقق',{exact:true}).waitFor()
      await page.getByRole('button',{name:'تفعيل أو تمديد الاشتراك',exact:true}).click()
      await page.getByRole('textbox',{name:'كود التفعيل',exact:true}).waitFor()
      await page.getByRole('button',{name:'إخفاء حقل كود التفعيل',exact:true}).click()
      await page.locator('.workspace-header').getByRole('link',{name:'الرئيسية',exact:true}).count().then(async count=>{if(count===1)await page.locator('.workspace-header').getByRole('link',{name:'الرئيسية',exact:true}).click();else await page.goto(base+'/')})
      await dashboard.getByRole('heading',{name,exact:true}).waitFor()
    }
    if(activity==='grocery' && width===320){
      phase='UX09 narrow phone toolbar and keyboard access'
      await page.setViewportSize({width:280,height:740})
      await page.evaluate(()=>document.documentElement.dataset.textSize='large')
      await page.emulateMedia({reducedMotion:'reduce'})
      const shell=page.locator('.workspace-shell')
      await page.getByRole('button',{name:'هيئة الهاتف',exact:true}).click()
      assert.equal(await shell.getAttribute('data-layout-mode'),'phone')
      const header=page.locator('.workspace-header')
      assert.ok(await header.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Toolbar reflows at narrow width with enlarged text')
      for(const control of [
        ...['هيئة الهاتف','هيئة الكمبيوتر','تقليل الحركة','تسجيل الخروج'].map(name=>header.getByRole('button',{name,exact:true})),
        header.getByRole('button',{name:/^تفعيل الوضع (النهاري|الليلي)$/}),
        header.getByRole('link',{name:'إعدادات المحل',exact:true})
      ]){
        const box=await control.boundingBox()
        const name=await control.getAttribute('aria-label')
        assert.ok(box && box.x>=-1 && box.x+box.width<=281 && box.width>=44 && box.height>=44,name+' must remain reachable: '+JSON.stringify(box))
      }
      const skip=page.getByRole('link',{name:'انتقل إلى محتوى الصفحة',exact:true})
      const clipped=await skip.boundingBox()
      assert.ok(clipped && clipped.width<=1 && clipped.height<=1,'Unfocused skip link has no visible area')
      await skip.focus()
      const focused=await skip.boundingBox()
      assert.ok(focused && focused.height>=44 && focused.width>44,'Focused skip link is visible and usable')
      const skipContrast=(await measureContrast(page)).filter(row=>row.text==='انتقل إلى محتوى الصفحة')
      assert.ok(skipContrast.length>0,'Focused link is included in actual contrast audit')
      assert.ok(skipContrast.every(row=>row.status==='pass'),JSON.stringify(skipContrast))
      await skip.press('Enter')
      assert.equal(await page.evaluate(()=>document.activeElement.id),'workspace-content')
      assert.equal(await shell.getAttribute('dir'),'rtl')
      await page.evaluate(()=>document.documentElement.dataset.textSize='normal')
      await page.setViewportSize({width,height})
      await page.emulateMedia({reducedMotion:'no-preference'})
      console.log('PASS UX09: narrow 280px phone toolbar, enlarged text, RTL and keyboard skip target.')
    }
    phase='verify persisted setup and correct identity'
    // With the pinned runner waitForFunction(async () => false) resolves on
    // its first poll. Test the resolved IndexedDB data in Node instead.
    const deadline=Date.now()+45000
    let snapshot
    do {
      snapshot=await page.evaluate(async()=>{
        const {db}=await import('/src/data/db.ts')
        return db.transaction('r',[db.stores,db.cashAccounts,db.cashMovements,db.syncEntityMappings,db.syncOutbox],async()=>{
          const stores=await db.stores.toArray()
          const cash=await db.cashAccounts.toArray()
          const movements=await db.cashMovements.toArray()
          const mappings=await db.syncEntityMappings.where('entityType').equals('cashMovement').toArray()
          const pending=await db.syncOutbox.count()
          return {stores,cash,movements,mappings,pending}
        })
      })
      if(snapshot.stores[0]?.syncStatus==='linked' && snapshot.pending===0) break
      await new Promise(resolve=>setTimeout(resolve,100))
    } while(Date.now()<deadline)
    if(snapshot.stores[0]?.syncStatus!=='linked' || snapshot.pending!==0){
      throw new Error('Setup not linked: '+JSON.stringify({activity,width,status:snapshot.stores[0]?.syncStatus,
        pending:snapshot.pending,movements:snapshot.movements.length,mappings:snapshot.mappings.length}))
    }
    assert.equal(snapshot.stores.length,1)
    const store=snapshot.stores[0]
    assert.equal(store.ownerUserId,user.id)
    assert.equal(store.name,name)
    assert.equal(store.activity,activity)
    assert.equal(snapshot.cash.filter(x=>x.storeId===store.id).length,1)
    const cash=snapshot.cash.find(x=>x.storeId===store.id)
    assert.equal(cash.openingBalance,amount)
    assert.equal(cash.balance,amount)
    const movements=snapshot.movements.filter(x=>x.storeId===store.id)
    // Preserve the strict one-opening-movement invariant, even during sync.
    // Report only synthetic movement types and account-link relationship on failure.
    assert.equal(movements.length,1,'Opening movement count; diagnostic: '+JSON.stringify(movements.map(x=>({type:x.type,direction:x.direction,amount:x.amount,referenceMatchesAccount:x.referenceId===cash.id}))))
    const [movement]=movements
    assert.deepEqual([movement.type,movement.direction,movement.referenceId,movement.amount],['opening','in',cash.id,amount])
    const remote=await must(service.from('cash_movements').select('id,amount,movement_type').eq('store_id',store.id))
    assert.equal(remote.length,1)
    assert.equal(remote[0].amount,amount)
    assert.equal(remote[0].movement_type,'opening')
    assert.equal(snapshot.mappings.length,1)
    const [mapping]=snapshot.mappings
    assert.equal(mapping.storeId,store.id)
    assert.equal(mapping.localId,movement.id)
    assert.equal(mapping.remoteId,remote[0].id)
    if(activity==='pharmacy'){
      phase='pharmacy authenticated onboarding, restore and synchronized catalog'
      assert.deepEqual(await must(service.from('stores').select('activity').eq('id',store.id)),[{activity:'pharmacy'}])
      const ph=page.locator('.ph')
      await ph.getByText(/تاريخ الخادم/).waitFor()
      await ph.locator('.ph-actions a[href="/products"]').click()
      await ph.getByLabel('الاسم التجاري',{exact:true}).fill('صنف اختبار')
      await ph.getByLabel('التصنيف').selectOption('عام')
      await ph.getByLabel('سعر الوحدة الأساسية',{exact:true}).fill('100')
      await ph.getByRole('button',{name:'حفظ الصنف'}).click()
      await ph.getByText(/حُفظ التعريف/).waitFor()
      await ph.getByRole('button',{name:'تحديث',exact:true}).waitFor()
      assert.deepEqual(await must(service.from('products').select('name,quantity').eq('store_id',store.id)),[{name:'صنف اختبار',quantity:0}])
      await page.goto(base+'/')
      await ph.getByText(/تاريخ الخادم/).waitFor()
      await ph.locator('.ph-actions a[href="/purchases"]').click()
      phase='pharmacy receipt and sale on isolated Supabase'
      await ph.getByText('صنف اختبار').first().click()
      await ph.getByLabel(/تكلفة الوحدة/).fill('50')
      await ph.getByLabel('الكمية',{exact:true}).fill('10')
      await ph.getByLabel('رقم التشغيلة',{exact:true}).fill('T1')
      await ph.getByLabel('الصلاحية',{exact:true}).fill('2098-09-30')
      await ph.getByText('إضافة للفاتورة',{exact:true}).click()
      await ph.getByLabel('رقم فاتورة المورد').fill('P1')
      await ph.getByText('إضافة مورد',{exact:true}).click()
      await ph.getByPlaceholder('الاسم',{exact:true}).fill('مورد اختبار')
      await ph.getByText('حفظ الاسم',{exact:true}).click()
      await ph.getByRole('button',{name:/تأكيد التوريد/}).click()
      await ph.getByText(/أكّد الخادم/).waitFor()
      await ph.getByRole('button',{name:'تحديث',exact:true}).waitFor()
      await page.goto(base+'/pos')
      await ph.getByText(/تاريخ الخادم/).waitFor()
      await ph.getByText('صنف اختبار',{exact:true}).click()
      await ph.getByText('إضافة للفاتورة',{exact:true}).click()
      await ph.getByRole('button',{name:/إتمام البيع/}).click()
      await ph.getByRole('button',{name:/طباعة الفاتورة/}).waitFor()
      assert.deepEqual(await must(service.from('products').select('quantity').eq('store_id',store.id)),[{quantity:9}])
      assert.deepEqual(await must(service.from('cash_accounts').select('balance').eq('store_id',store.id)),[{balance:amount-500+100}])
      assert.equal((await must(service.from('sales').select('id').eq('store_id',store.id))).length,1)
      phase='pharmacy logout, protected-route reload and same-account restoration'
      await page.getByRole('button',{name:'تسجيل الخروج',exact:true}).click()
      await page.getByRole('heading',{name:'تسجيل الدخول',exact:true}).waitFor()
      assert.equal(await page.locator('.workspace-shell').count(),0)
      await page.goto(base+'/pos')
      await page.getByRole('heading',{name:'تسجيل الدخول',exact:true}).waitFor()
      assert.equal(await page.locator('.ph').count(),0)
      await page.locator('input[autocomplete="email"]').fill(email)
      await page.locator('input[autocomplete="current-password"]').fill(password)
      await page.getByRole('button',{name:'دخول إلى حسابي',exact:true}).click()
      await ph.getByText(/تاريخ الخادم/).waitFor()
      await page.goto(base+'/')
      await ph.locator('.ph-hero').waitFor()
      assert.equal(await ph.locator('.ph-store-name').innerText(),name)
      assert.deepEqual(await must(service.from('products').select('quantity').eq('store_id',store.id)),[{quantity:9}])
      assert.deepEqual(await must(service.from('cash_accounts').select('balance').eq('store_id',store.id)),[{balance:amount-500+100}])
      assert.equal((await must(service.from('sales').select('id').eq('store_id',store.id))).length,1)
      console.log('PASS pharmacy sign-out, protected route denial, same-account sign-in and unchanged business records.')
      assert.deepEqual(errors,[])
      await context.close()
      console.log('PASS authenticated pharmacy setup, sync, restore, purchase and sale with matching stock and cash.')
      continue
    }
    if(activity==='grocery'||activity==='restaurant'){
      phase='empty store, one shortcut and browser back'
      const geometry=await page.evaluate(()=>{
        const shell=document.querySelector('.workspace-shell')
        const footer=document.querySelector('.mobile-bottom-nav')
        const available=footer?.getBoundingClientRect().height ? footer.getBoundingClientRect().top : innerHeight
        const links=[...document.querySelectorAll('.daily-gateway-list a')].map(a=>a.getBoundingClientRect())
        return {mode:shell.dataset.layoutMode,overflow:document.documentElement.scrollWidth-innerWidth,
          visible:links.filter(r=>r.top>=0 && r.bottom<=available).length,
          first:Math.round(links[0].top),minHeight:Math.min(...links.map(r=>r.height))}
      })
      console.log('Home geometry',activity,width,JSON.stringify(geometry))
      assert.equal(geometry.mode,width>=1024?'desktop':'phone')
      assert.equal(geometry.overflow,0)
      assert.ok(geometry.minHeight>=44)
      assert.ok(geometry.visible>=1,'The primary sale shortcut must be visible before scrolling')
      await dashboard.locator('.daily-gateway-list a[href="/pos"]').click()
      await page.getByRole('heading',{level:1,name:activity==='restaurant'?'المطعم والطلبات':'البيع السريع',exact:true}).waitFor()
      if(activity==='grocery') await page.getByText('لا توجد منتجات في هذا المحل بعد',{exact:true}).waitFor()
      await page.goBack()
      await dashboard.getByRole('heading',{name,exact:true}).waitFor()
      const after=await page.evaluate(async()=>{
        const {db}=await import('/src/data/db.ts')
        return [await db.sales.count(),await db.purchases.count(),await db.stockMovements.count(),
          await db.cashMovements.count(),(await db.cashAccounts.toArray())[0].balance,await db.syncOutbox.count()]
      })
      assert.deepEqual(after,[0,0,0,1,amount,0])
    }
    phase='verify activity-specific catalog without restriction'
    const management=dashboard.locator('.home-management')
    assert.equal(await management.locator('.home-management-primary').isVisible(),true,'Primary management shortcuts are immediately visible')
    const productsLink=management.locator('a[href="/products"]')
    assert.equal(await productsLink.count(),1,'The products directory must have one management link')
    await productsLink.click()
    await page.getByRole('button',{name:activity==='restaurant'?'إضافة مكوّن أو مستلزم':'إضافة منتج',exact:false}).click()
    const choices=page.getByLabel('ما نوع البضاعة؟')
    const options=await choices.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value))
    assert.equal(options[0],'')
    const categories=['مواد غذائية وبقالة','ملابس','أحذية','عطور وتجميل','جوالات وإلكترونيات','أدوات منزلية','إكسسوارات','جملة وتوزيع']
    assert.deepEqual(new Set(options.slice(1)),new Set(categories))
    const preferred={grocery:'مواد غذائية وبقالة',restaurant:'مواد غذائية وبقالة',electronics:'جوالات وإلكترونيات',clothing:'ملابس',perfume:'عطور وتجميل',household:'أدوات منزلية',wholesale:'جملة وتوزيع',mixed:'مواد غذائية وبقالة'}
    assert.equal(options[1],preferred[activity])
    await choices.selectOption('إكسسوارات')
    assert.equal(await choices.inputValue(),'إكسسوارات')
    await page.locator('#product-editor').getByRole('button',{name:'إغلاق',exact:true}).click()
    if(activity==='restaurant'){
      phase='restaurant online receipt replay and manual confirmation'
      await page.goBack()
      await dashboard.locator('.daily-gateway-list a[href="/pos"]').click()
      await page.getByRole('heading',{level:1,name:'المطعم والطلبات',exact:true}).waitFor()
      // Use the actual verified cloud adapter, and seed one already-confirmed order
      // on this disposable store to model a lost acknowledgement.
      const seeded=await page.evaluate(async storeId=>{
        const {saveRestaurantMenuItemCloud,createRestaurantOrderCloud}=await import('/src/data/restaurantCloud.ts')
        const {scopedWorkspaceStorageKey}=await import('/src/data/workspaceDatabaseScope.ts')
        const id=crypto.randomUUID(), portionId=crypto.randomUUID(), key=crypto.randomUUID(), now=new Date().toISOString()
        await saveRestaurantMenuItemCloud(storeId,{id,name:'وجبة اختبار',category:'وجبات',portions:[{id:portionId,label:'حصة',priceYer:500}],addons:[],active:true,createdAt:now,updatedAt:now})
        const input={customerLabel:'اختبار إعادة الإرسال',lines:[{id:crypto.randomUUID(),menuItemId:id,itemNameSnapshot:'وجبة اختبار',portionId,portionLabelSnapshot:'حصة',quantity:1,unitPriceYer:500,addons:[],lineTotalYer:500}]}
        await createRestaurantOrderCloud(storeId,input,key)
        const storageKey=scopedWorkspaceStorageKey('daftar-restaurant-pending-v1:',storeId)
        localStorage.setItem(storageKey,JSON.stringify({key,fingerprint:JSON.stringify(input)}))
        return {key,storageKey}
      },store.id)
      const beforeOrders=await must(service.from('restaurant_orders').select('id,idempotency_key,total_yer').eq('store_id',store.id))
      assert.equal(beforeOrders.length,1)
      assert.equal(beforeOrders[0].idempotency_key,seeded.key)
      let attempts=0
      await page.route('**/rest/v1/rpc/create_restaurant_order_checked',route=>{attempts++;return route.continue()})
      await page.reload()
      await page.getByRole('button',{name:'استعادة الطلب المعلق',exact:true}).waitFor()
      await page.getByRole('button',{name:'إعادة إرسال المحاولة الأصلية',exact:true}).waitFor()
      // Allow mount effects to run. A pending receipt must not cause a new RPC.
      assert.equal(attempts,0)
      assert.equal(await page.getByLabel('اسم العميل (اختياري)').isDisabled(),true)
      const retry=page.getByRole('button',{name:'إعادة إرسال المحاولة الأصلية',exact:true})
      await retry.click()
      await page.waitForFunction(key=>localStorage.getItem(key)===null,seeded.storageKey)
      assert.equal(attempts,1)
      const afterOrders=await must(service.from('restaurant_orders').select('id,idempotency_key,total_yer').eq('store_id',store.id))
      assert.deepEqual(afterOrders,beforeOrders)
      assert.equal((await must(service.from('sales').select('id').eq('store_id',store.id))).length,0)
      const afterCash=await must(service.from('cash_movements').select('id,amount,movement_type').eq('store_id',store.id))
      assert.deepEqual(afterCash,remote)
      console.log('PASS Stage 4: manual restaurant retry of confirmed receipt; no automatic replay, duplicate order, sale or cash movement.')
      phase='mobile restaurant portion count contrast'
      await page.setViewportSize({width:390,height:844})
      const countLabel=page.getByText('حصة واحدة',{exact:true})
      await countLabel.waitFor()
      const originalDark=await page.evaluate(()=>document.documentElement.classList.contains('dark'))
      for(const dark of [false,true]){
        await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),dark)
        const result=await countLabel.evaluate(el=>{
          const rgb=s=>{const m=s.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);if(!m)throw Error('Expected opaque RGB: '+s);return m.slice(1).map(Number)}
          const lum=a=>a.map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[0.2126,0.7152,0.0722][i],0)
          const fg=lum(rgb(getComputedStyle(el).color))
          const backgrounds=['--ds-canvas','--ds-surface','--ds-surface-soft'].map(token=>lum(rgb((()=>{const probe=document.createElement('span');probe.style.color='var('+token+')';document.body.append(probe);const c=getComputedStyle(probe).color;probe.remove();return c})())))
          return {dark:document.documentElement.classList.contains('dark'),ratio:Math.min(...backgrounds.map(bg=>(Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05)))}
        })
        assert.equal(result.dark,dark)
        assert.ok(result.ratio>=4.5,JSON.stringify(result))
        console.log('PASS mobile restaurant portion label contrast',JSON.stringify(result))
      }
      await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),originalDark)
      for(const [width,height] of [[320,740],[360,800],[390,844],[430,932],[768,1024],[1440,900]]){
        await page.setViewportSize({width,height})
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        const geometry=await page.evaluate(()=>({width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,direction:getComputedStyle(document.querySelector('.workspace-shell')).direction}))
        assert.equal(geometry.scrollWidth,geometry.width,JSON.stringify(geometry))
        assert.equal(geometry.direction,'rtl')
      }
      console.log('PASS restaurant actual workspace: six widths, RTL and no document overflow.')
      if(process.env.VISUAL_AUTH_DIR){
        phase='visual audit restaurant, authenticated actual workspace'
        const output=process.env.VISUAL_AUTH_DIR
        await mkdir(output,{recursive:true})
        const cases=[]
        await page.emulateMedia({reducedMotion:'reduce'})
        // Change the actual React-owned workspace preference, not just its
        // root class. Freeze finite presentation effects before measuring.
        const selectTheme=async dark=>{
          const current=await page.evaluate(()=>document.documentElement.classList.contains('dark'))
          if(current!==dark)await page.getByRole('button',{name:dark?'تفعيل الوضع الليلي':'تفعيل الوضع النهاري',exact:true}).click()
          await page.waitForFunction(dark=>document.documentElement.classList.contains('dark')===dark,dark)
          await page.getByRole('button',{name:dark?'تفعيل الوضع النهاري':'تفعيل الوضع الليلي',exact:true}).waitFor()
          await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>setTimeout(resolve,250));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})
        }
        // Restore the theme managed by React if the earlier legacy probe
        // temporarily changed the root CSS class.
        const currentTheme=await page.getByRole('button',{name:'تفعيل الوضع النهاري',exact:true}).count()===1
        await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),currentTheme)
        for(const [width,height] of [[390,844],[1440,900]])for(const dark of [false,true]){
          await page.setViewportSize({width,height})
          await selectTheme(dark)
          await page.screenshot({path:join(output,'restaurant-'+width+'-'+(dark?'dark':'light')+'.png'),fullPage:true,animations:'disabled'})
          const rows=await measureContrast(page)
          assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('dark')),dark)
          cases.push(...rows.map(row=>({...row,screen:'restaurant',width,dark})))
          const activation=page.getByRole('button',{name:'لدي كود تفعيل أو أريد تمديد الاشتراك',exact:true})
          await activation.click()
          await page.getByRole('textbox',{name:'كود التفعيل',exact:true}).waitFor()
          const activationRows=await measureContrast(page)
          cases.push(...activationRows.map(row=>({...row,screen:'restaurant-activation-open',width,dark})))
          await page.screenshot({path:join(output,'activation-'+width+'-'+(dark?'dark':'light')+'.png'),fullPage:true,animations:'disabled'})
          await page.getByRole('button',{name:'إخفاء حقل كود التفعيل',exact:true}).click()
        }
        const report=reportContrast(cases)
        await writeFile(join(output,'restaurant-contrast.json'),JSON.stringify({...report,cases},null,2))
        console.log('VISUAL-RESTAURANT '+JSON.stringify({...report.totals,methods:report.methods,unresolvedReasons:report.unresolvedReasons}))
        for(const row of report.failures.slice(0,30))console.log('VISUAL-RESTAURANT-FAIL '+JSON.stringify(row))
        await selectTheme(originalDark)
        await page.emulateMedia({reducedMotion:'no-preference'})
        assert.equal(report.totals.fail,0,'Authenticated visual contrast below threshold')
        assert.equal(report.totals.unresolved,0,'Authenticated visual contrast unresolved')
      }
      phase='E18 offline draft, explicit price review and lost acknowledgement'
      await page.setViewportSize({width:768,height:1024})
      await page.unroute('**/rest/v1/rpc/create_restaurant_order_checked')
      const readAttempt=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),seeded.storageKey)
      const orderRows=()=>must(service.from('restaurant_orders').select('id,idempotency_key,total_yer').eq('store_id',store.id))
      await page.locator('.menu-items button').filter({hasText:'حصة'}).click()
      await page.getByLabel('اسم العميل (اختياري)').fill('E18 offline')
      await context.setOffline(true)
      await page.getByRole('button',{name:'حفظ طلب معلق محلياً',exact:true}).click()
      await page.getByText('حُفظ الطلب محلياً دون تأكيد أو تحصيل.',{exact:false}).waitFor()
      const original=await readAttempt()
      assert.ok(original.key)
      assert.equal(JSON.parse(original.fingerprint).lines[0].unitPriceYer,500)
      assert.deepEqual(await orderRows(),beforeOrders)
      await context.setOffline(false)
      await page.evaluate(async ({storeId,raw})=>{
        const {saveRestaurantMenuItemCloud}=await import('/src/data/restaurantCloud.ts')
        const line=JSON.parse(raw.fingerprint).lines[0],now=new Date().toISOString()
        await saveRestaurantMenuItemCloud(storeId,{id:line.menuItemId,name:line.itemNameSnapshot,category:'وجبات',portions:[{id:line.portionId,label:line.portionLabelSnapshot,priceYer:650}],addons:[],active:true,createdAt:now,updatedAt:now})
      },{storeId:store.id,raw:original})
      await page.reload()
      await page.getByRole('button',{name:'إعادة إرسال المحاولة الأصلية',exact:true}).click()
      const review=page.getByRole('button',{name:'مراجعة الأسعار واعتمادها',exact:true})
      await review.waitFor()
      assert.deepEqual(await readAttempt(),original)
      assert.deepEqual(await orderRows(),beforeOrders)
      // Review loads the menu asynchronously; wait for each native dialog
      // response before registering the next handler (never accept a prior dialog).
      const respondToReview=async accept=>{
        const handled=new Promise((resolve,reject)=>{
          page.once('dialog',dialog=>{
            const message=dialog.message()
            ;(accept?dialog.accept():dialog.dismiss()).then(()=>resolve(message),reject)
          })
        })
        const [,message]=await Promise.all([review.click(),handled])
        assert.match(message,/اعتماد الأسعار الجديدة/)
        await page.waitForFunction(()=>document.querySelector('[aria-busy="true"]')===null)
      }
      await respondToReview(false)
      assert.deepEqual(await readAttempt(),original)
      await respondToReview(true)
      await page.getByText('تم اعتماد الأسعار في المسودة فقط.',{exact:false}).waitFor()
      const repriced=await readAttempt()
      assert.equal(repriced.key,original.key)
      assert.equal(JSON.parse(repriced.fingerprint).lines[0].unitPriceYer,650)
      assert.deepEqual(await orderRows(),beforeOrders)
      let lostOrderAck=false
      await page.route('**/rest/v1/rpc/create_restaurant_order_checked',async route=>{
        const response=await route.fetch()
        if(!response.ok())return route.fulfill({response})
        lostOrderAck=true
        await route.abort('failed')
      },{times:1})
      await page.getByRole('button',{name:'إعادة إرسال المحاولة الأصلية',exact:true}).click()
      const networkAlert=page.getByRole('alert').filter({hasText:'تعذر الاتصال بخادم المطعم أو انقطع الرد'})
      await networkAlert.waitFor()
      const message=await networkAlert.innerText()
      assert.match(message,/لا يمكن تأكيد نتيجة العملية الآن/)
      assert.doesNotMatch(message,/fetch|TypeError/i)
      assert.equal(lostOrderAck,true)
      assert.deepEqual(await readAttempt(),repriced)
      const committed=(await orderRows()).filter(row=>row.idempotency_key===original.key)
      assert.equal(committed.length,1)
      assert.equal(committed[0].total_yer,650)
      await page.reload()
      await page.getByRole('button',{name:'إعادة إرسال المحاولة الأصلية',exact:true}).click()
      await page.waitForFunction(key=>localStorage.getItem(key)===null,seeded.storageKey)
      assert.deepEqual((await orderRows()).filter(row=>row.idempotency_key===original.key),committed)
      assert.equal((await must(service.from('sales').select('id').eq('store_id',store.id))).length,0)
      assert.deepEqual(await must(service.from('cash_movements').select('id,amount,movement_type').eq('store_id',store.id)),remote)
      console.log('PASS E18 offline save, reject stale price, dismiss/approve repricing, lost acknowledgement and same-key replay.')
      phase='E18 concurrent settlement and lost response recovery'
      const orderId=committed[0].id
      await page.evaluate(async ({storeId,orderId})=>{
        const {setRestaurantOrderStatusCloud}=await import('/src/data/restaurantCloud.ts')
        for(const status of ['preparing','ready','delivered'])await setRestaurantOrderStatusCloud(storeId,orderId,status)
      },{storeId:store.id,orderId})
      const secondContext=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'})
      contexts.push(secondContext)
      await secondContext.route('**/*',route=>[base,process.env.API_URL].includes(new URL(route.request().url()).origin)?route.continue():route.abort())
      const second=await secondContext.newPage()
      await second.goto(base+'/tests/browser/stage5.html')
      await second.waitForFunction(()=>Boolean(window.stage5))
      await second.evaluate(({email,password})=>window.stage5.signIn(email,password),{email,password})
      await page.reload()
      await page.getByRole('heading',{name:'المطعم والطلبات',exact:true}).waitFor()
      await page.getByRole('button',{name:'كل الطلبات',exact:true}).click()
      const ticket=page.locator('.order-ticket').filter({hasText:'E18 offline'})
      await ticket.getByRole('button',{name:'تسجيل التحصيل والفاتورة',exact:true}).click()
      let secondReceipt,firstReceipt
      const settlementRoute='**/rest/v1/rpc/settle_restaurant_order'
      await page.route(settlementRoute,async route=>{
        const args=route.request().postDataJSON()
        // Independent browser sessions issue the same financial RPC concurrently.
        const [response,other]=await Promise.all([route.fetch(),second.evaluate(async args=>{
          const {getSupabaseClient}=await import('/src/supabaseClient.ts')
          return getSupabaseClient().rpc('settle_restaurant_order',args)
        },args)])
        secondReceipt=other
        firstReceipt=await response.json()
        if(!response.ok())return route.fulfill({response})
        await route.abort('failed')
      },{times:1})
      await page.getByRole('button',{name:'تأكيد التحصيل وإصدار الفاتورة',exact:true}).click()
      await page.getByText('يوجد تحصيل غير مؤكد محفوظ.',{exact:false}).waitFor()
      await page.waitForFunction(()=>document.querySelector('[aria-busy="true"]')===null)
      assert.equal(firstReceipt?.ok,true)
      assert.equal(secondReceipt?.error,null)
      assert.equal(secondReceipt?.data?.ok,true)
      assert.deepEqual([firstReceipt.replayed,secondReceipt.data.replayed].sort(),[false,true])
      const sales=await must(service.from('sales').select('id').eq('store_id',store.id))
      assert.equal(sales.length,1)
      const settledCash=await must(service.from('cash_movements').select('id,amount,movement_type').eq('store_id',store.id))
      assert.equal(settledCash.length,remote.length+1)
      assert.deepEqual(settledCash.filter(row=>row.id!==remote[0].id).map(row=>row.amount),[650])
      await page.reload()
      await page.getByRole('button',{name:'كل الطلبات',exact:true}).click()
      await ticket.getByRole('button',{name:'طباعة الفاتورة',exact:true}).waitFor()
      await page.getByRole('button',{name:'استعادة التحصيل الأصلي',exact:true}).click()
      await page.getByRole('button',{name:'تأكيد التحصيل وإصدار الفاتورة',exact:true}).click()
      await page.getByText('تم تأكيد التحصيل دون تكرار.',{exact:true}).waitFor()
      assert.deepEqual(await must(service.from('sales').select('id').eq('store_id',store.id)),sales)
      assert.deepEqual(await must(service.from('cash_movements').select('id,amount,movement_type').eq('store_id',store.id)),settledCash)
      await secondContext.close()
      console.log('PASS E18 two independent authenticated browser sessions, concurrent settlement, lost acknowledgement, one invoice and one cash receipt.')

    }
    assert.deepEqual(errors,[])
    await context.close()
  }
  console.log('PASS authenticated design discovery: actual sign-in, all nine activities including pharmacy, first-run setup, duplicate click, owner identity and persisted opening cash.')
}catch(error){
  console.error('Authenticated design discovery failed at: '+phase+' / '+testedActivity)
  throw error
}finally{
  await Promise.all(contexts.map(c=>c.close()))
  await browser.close()
}

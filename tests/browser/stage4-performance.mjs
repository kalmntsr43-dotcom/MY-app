// Measure real input-to-render latency, not CSS duration or Playwright wait time.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const {chromium}=await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const browser=await chromium.launch({headless:true})
const results=[]
try{
  for(const [width,height] of [[390,844],[1440,900]]){
    const page=await browser.newPage({viewport:{width,height},hasTouch:width<600,reducedMotion:'no-preference'})
    await page.route('**/*',route=>new URL(route.request().url()).origin==='http://127.0.0.1:4173'?route.continue():route.abort())
    await page.goto('http://127.0.0.1:4173/tests/browser/')
    await page.waitForFunction(()=>typeof window.stage3Snapshot==='function')
    const snapshot=await page.evaluate(()=>window.stage3Snapshot())
    async function measure(name,trigger,selector,attribute,value){
      await trigger.waitFor({state:'visible'})
      await trigger.evaluate((el,{selector,attribute,value})=>{
        window.stage4Latency=null
        el.addEventListener('click',()=>{
          const start=performance.now()
          function frame(){
            const target=document.querySelector(selector)
            const visible=target&&target.getClientRects().length>0&&getComputedStyle(target).visibility==='visible'
            const ready=visible&&(!attribute||target.getAttribute(attribute)===value)
            if(ready){requestAnimationFrame(()=>{window.stage4Latency=performance.now()-start});return}
            if(performance.now()-start<5000)requestAnimationFrame(frame)
            else window.stage4Latency=5000
          }
          requestAnimationFrame(frame)
        },{once:true,capture:true})
      },{selector,attribute,value})
      await trigger.click()
      await page.waitForFunction(()=>typeof window.stage4Latency==='number')
      const ms=await page.evaluate(()=>window.stage4Latency)
      results.push({width,name,ms:Math.round(ms*10)/10})
    }
    const nav=path=>page.locator('nav[aria-label="مسارات الاختبار"] a[href="'+path+'"]')
    for(let iteration=0;iteration<3;iteration++){
      await measure('home',nav('/'),'.dashboard-page')
      await measure('inventory',nav('/inventory'),'.page-inventory')
      await measure('debt',nav('/debts'),'.page-debt')
      await measure('debt dialog',page.getByRole('button',{name:'إضافة دين',exact:true}).first(),'#opening-debt','open','')
      await page.getByRole('dialog',{name:'إضافة دين مستقل'}).getByRole('button',{name:'إلغاء',exact:true}).click()
      await measure('reports',nav('/reports'),'.page-reports')
      await measure('products',nav('/products'),'.page-products')
      await measure('barcode disclosure',page.locator('.products-barcode-panel summary'),'.products-barcode-panel','open','')
      await page.locator('.products-barcode-panel summary').click()
      await measure('cash',nav('/cash'),'.page-cash')
      await measure('settings',nav('/settings'),'.page-settings')
      await measure('sale',nav('/pos'),'.quick-sale-page')
    }
    assert.deepEqual(await page.evaluate(()=>window.stage3Snapshot()),snapshot,'Read-only performance fixture')
    await page.close()
  }
  for (const size of [1000,10000]) await catalogWorkload(browser,size)
}finally{
  const times=results.map(r=>r.ms).sort((a,b)=>a-b)
  const stats={count:times.length,within200:times.filter(x=>x<=200).length,median:times[Math.floor(times.length/2)],p95:times[Math.ceil(times.length*.95)-1],max:times.at(-1)}
  console.log('STAGE4-PERFORMANCE '+JSON.stringify(stats))
  await writeFile(join(process.env.DESIGN_BASELINE_DIR,'performance.json'),JSON.stringify({stats,results},null,2))
  await browser.close()
}
assert.equal(results.length,60)
assert.ok(results.filter(row=>row.ms<=200).length>=57,'At least 95% of local interactions must render within 200ms')

// PERF10: private contexts use only the isolated Stage 3 IndexedDB fixture.
// Keep timing separate from the existing 60-interaction acceptance gate.
async function catalogWorkload(browser, size) {
  const page = await browser.newPage({ viewport: {width:390, height:844} })
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin==='http://127.0.0.1:4173' ? route.continue() : route.abort())
    await page.goto('http://127.0.0.1:4173/tests/browser/')
    await page.waitForFunction(()=>typeof window.stage3Snapshot==='function')
    await page.locator('nav[aria-label="مسارات الاختبار"] a[href="/cash"]').click()
    await page.locator('.page-cash').waitFor()
    const samples = await page.evaluate(async size => {
      const {db} = await import('/src/data/db.ts')
      const {createPosProductSearch} = await import('/src/features/sale/posSearch.ts')
      const {createVariantBarcodeLookup} = await import('/src/features/sale/barcodeLookup.ts')
      const {historicalDebtBalances} = await import('/src/domain/historicalDebt.ts')
      const seed = await db.products.get('stage3-product')
      const storeId = seed.storeId
      const products = Array.from({length:size}, (_,i)=>({...seed, id:'perf-'+i, name:'PERF10-'+i,
        barcode:'B'+i, unitBarcode:'B'+i, cartonBarcode:undefined, archived:false}))
      await db.products.bulkAdd(products.slice(1))
      const variants = products.map((p,i)=>({productId:p.id, barcode:'V'+i, archived:false}))
      const lookup = createVariantBarcodeLookup(variants)
      const search = createPosProductSearch(products)
      const customers = products.map(p=>({storeId,id:p.id,balance:1}))
      const debts = customers.map(p=>({storeId,id:p.id,partyId:p.id,partyType:'customer',dateKey:'2026-01-01',
        originalAmount:1,remainingAmount:1,settled:false,referenceId:storeId}))
      const ms = (count, action) => {
        const times=[]
        for(let i=0;i<count;i++){
          const start=performance.now()
          action()
          times.push(performance.now()-start)
        }
        return +times.sort((a,b)=>a-b)[Math.floor(count/2)].toFixed(2)
      }
      const reportMs = ms(3,()=>{
        const result = historicalDebtBalances({storeId,end:'2026-01-01',debts,customers,payments:[],allocations:[],
          sales:[],purchases:[],suppliers:[],saleReturns:[],purchaseReturns:[],cashMovements:[],cancelDate:()=>undefined})
        if(result.periodClosingCustomerDebt!==size)throw Error('Incorrect historical total')
      })
      const search20Ms = ms(5,()=>{
        for(let i=0;i<20;i++)if(search('perf10-'+(size-i-1)).length!==1)throw Error('Search mismatch')
      })
      const barcode1000Ms = ms(5,()=>{
        for(let i=0;i<1000;i++)if(lookup('V'+i)[0].productId!=='perf-'+i)throw Error('Scanner mismatch')
      })
      return {size,reportMs,search20Ms,barcode1000Ms}
    },size)
    const pos=page.locator('nav[aria-label="مسارات الاختبار"] a[href="/pos"]')
    await pos.evaluate(el=>el.addEventListener('click',()=>{window.perfStart=performance.now()},{once:true,capture:true}))
    await pos.click()
    await page.waitForSelector('.quick-sale-product-card')
    samples.openMs=await page.evaluate(()=>Math.round(performance.now()-window.perfStart))
    const target='PERF10-'+(size-1)
    const input=page.locator('#pos-product-search')
    await input.evaluate(el=>el.addEventListener('input',()=>{window.perfStart=performance.now()},{once:true,capture:true}))
    await input.fill(target)
    await page.locator('.quick-sale-product-card').getByText(target,{exact:true}).waitFor()
    samples.filterMs=await page.evaluate(()=>Math.round(performance.now()-window.perfStart))
    assert.equal(await page.locator('.quick-sale-product-card').count(),1)
    await page.locator('.quick-sale-product-card .quick-sale-add-product').click()
    await page.waitForFunction(name=>document.body.innerText.split(name).length>=3,target)
    console.log('PERF10-CATALOG '+JSON.stringify(samples))
    const initialListeners=await listenerCounts(page)
    const favorite=page.locator('.quick-sale-product-card .sale-favorite')
    await favorite.click()
    assert.equal(await favorite.getAttribute('aria-pressed'),'true')
    await input.fill('')
    await input.fill(target)
    await page.locator('.quick-sale-product-card').getByText(target,{exact:true}).waitFor()
    assert.equal(await favorite.getAttribute('aria-pressed'),'true')
    // Insert out-of-scope and archived rows only after timing the fixed-size workload.
    await page.evaluate(async () => {
      const {db} = await import('/src/data/db.ts')
      const seed = await db.products.get('stage3-product')
      await db.products.bulkAdd([
        {...seed,id:'archived-control',name:'NOT-VISIBLE-ARCHIVED',archived:true},
        {...seed,id:'foreign-control',name:'NOT-VISIBLE-FOREIGN',storeId:'foreign-perf10'},
      ])
      const option = {storeId:seed.storeId,productId:'perf-1',size:'M',color:'Red',quantity:5,stockValue:500,
        unitCost:100,retailPrice:150,wholesalePrice:130,reorderLevel:1,attributes:{},archived:false,
        createdAt:seed.createdAt,updatedAt:seed.updatedAt}
      await db.productVariants.bulkAdd([
        {...option,id:'live',barcode:'V101'},
        {...option,id:'archived',barcode:'V101',archived:true},
        {...option,id:'foreign',barcode:'V101',storeId:'foreign-perf10'},
        {...option,id:'collision',barcode:'B123',size:'L'},
      ])
    })
    await page.locator('nav[aria-label="مسارات الاختبار"] a[href="/products"]').click()
    const list=page.locator('.catalog-list')
    const cards=list.locator('.catalog-item')
    await cards.first().waitFor()
    assert.equal(await cards.count(),50)
    const first=await cards.first().innerText()
    await list.getByRole('button',{name:'التالي',exact:true}).click()
    assert.notEqual(await cards.first().innerText(),first)
    assert.equal(await cards.count(),50)
    if (size === 1000) {
      const secondPage=await cards.first().innerText()
      const printed=await page.evaluate(()=>{
        window.dispatchEvent(new Event('beforeprint'))
        return document.querySelectorAll('.catalog-item').length
      })
      assert.equal(printed,size)
      await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')))
      await page.waitForFunction(()=>document.querySelectorAll('.catalog-item').length===50)
      assert.equal(await cards.first().innerText(),secondPage)
      console.log('PERF10-PRINT PASS '+printed)
    }
    await list.getByRole('button',{name:'السابق',exact:true}).click()
    assert.equal(await cards.first().innerText(),first)
    await page.getByLabel('البحث في المنتجات بالاسم أو الباركود أو التصنيف',{exact:true}).fill(target)
    await cards.getByText(target,{exact:true}).waitFor()
    assert.equal(await cards.count(),1)
    console.log('PERF10-CATALOG-PAGES PASS '+size)
    await page.getByLabel('البحث في المنتجات بالاسم أو الباركود أو التصنيف',{exact:true}).fill('NOT-VISIBLE')
    assert.equal(await cards.count(),0)
    await page.locator('nav[aria-label="مسارات الاختبار"] a[href="/inventory"]').click()
    const stock=page.locator('.inventory-product-card')
    await stock.first().waitFor()
    assert.equal(await stock.count(),50)
    const stockSearch=page.locator('.page-inventory input[type=search]').first()
    await stockSearch.fill(target)
    await stock.getByText(target,{exact:false}).waitFor()
    assert.equal(await stock.count(),1)
    await stockSearch.fill('NOT-VISIBLE')
    assert.equal(await stock.count(),0)
    await pos.evaluate(el=>el.addEventListener('click',()=>{
      const start=performance.now()
      const frame=()=>{
        if (document.querySelector('.quick-sale-product-card')?.getClientRects().length) {
          requestAnimationFrame(()=>{ window.posReadyMs=Math.round(performance.now()-start) })
        } else if (performance.now()-start<5000) requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    },{capture:true,once:true}))
    await pos.click()
    await page.waitForSelector('.quick-sale-product-card')
    await input.fill('NOT-VISIBLE')
    assert.equal(await page.locator('.quick-sale-product-card').count(),0)
    console.log('PERF10-SCOPE-AND-INVENTORY PASS '+size)
    await page.waitForFunction(()=>Number.isFinite(window.posReadyMs))
    const readyMs=await page.evaluate(()=>window.posReadyMs)
    await input.blur()
    const scan=async code=>{
      await page.keyboard.type(code)
      await page.keyboard.press('Enter')
    }
    await scan('B123')
    await page.getByText(/الباركود مرتبط بأكثر من صنف/).first().waitFor()
    assert.equal(await page.locator('.quick-sale-line').count(),0)
    await scan('V101')
    const line=page.locator('.quick-sale-line')
    await line.getByText(/PERF10-1/).first().waitFor()
    assert.equal(await line.count(),1)
    assert.match(await line.innerText(),/Red/)
    assert.equal(await line.locator('input[type=number]').first().inputValue(),'1')
    await scan('V101')
    await page.waitForFunction(()=>document.querySelector('.quick-sale-line input[type=number]')?.value==='2')
    assert.equal(await line.count(),1)
    console.log('PERF10-SCANNER PASS '+JSON.stringify({size,readyMs}))
    const returnedListeners=await listenerCounts(page)
    assert.deepEqual(returnedListeners,initialListeners,'A round trip through products and inventory must release scoped listeners')
    assert.ok(returnedListeners.keydown>=1)
    console.log('PERF10-LISTENERS PASS '+JSON.stringify({size,...returnedListeners}))
    await movementReport(page,size)
  } finally { await page.close() }
}

// Separate from the 60 interaction sample. All additions are local synthetic
// opening rows in a fresh browser context, with a foreign-store negative control.
async function movementReport(page,size) {
  await page.evaluate(async size=>{
    const {db}=await import('/src/data/db.ts')
    const {adenDateKey}=await import('/src/domain/ledger.ts')
    const today=adenDateKey()
    const time=new Date().toISOString()
    const movements=Array.from({length:size},(_,i)=>({
      id:'opening-'+i,storeId:'stage3-browser',createdAt:time,updatedAt:time,dateKey:today,
      productId:i ? 'perf-'+i : 'stage3-product',type:'opening',quantityChange:5,
      costImpact:500,carryingValueImpact:500,referenceId:'opening-'+i,
    }))
    await db.stockMovements.bulkAdd([...movements,{
      ...movements[0],id:'other-movement',storeId:'foreign-perf10',productId:'foreign-control',
    }])
  },size)
  const reports=page.locator('nav[aria-label="مسارات الاختبار"] a[href="/reports"]')
  await reports.evaluate(el=>el.addEventListener('click',()=>{
    window.reportStart=performance.now()
  },{capture:true,once:true}))
  await reports.click()
  const settings=page.getByRole('button',{name:'إعدادات التقرير',exact:true})
  await settings.waitFor()
  const loadMs=await page.evaluate(()=>Math.round(performance.now()-window.reportStart))
  await settings.click()
  assert.equal(await settings.getAttribute('aria-controls'),'report-display-options')
  await page.locator('#report-display-options input').check()
  const region=page.getByRole('region',{name:/^جدول حركة المخزون حسب الصنف/})
  const rows=region.locator('tbody > tr:has(td:nth-child(2))')
  await rows.first().waitFor()
  assert.equal(await rows.count(),50)
  const first=await rows.first().innerText()
  await region.getByRole('button',{name:'التالي',exact:true}).click()
  assert.notEqual(await rows.first().innerText(),first)
  assert.equal(await rows.count(),50)
  const [download]=await Promise.all([
    page.waitForEvent('download'),page.getByRole('button',{name:/تصدير CSV/}).click(),
  ])
  const csv=await readFile(await download.path(),'utf8')
  const records=csv.split(/\r?\n/).filter(line=>line.startsWith('"حركة المخزون",'))
  assert.equal(records.length,size)
  assert.equal(new Set(records.map(line=>line.split(',')[1])).size,size)
  assert.ok(records.every(line=>line.includes(',"1","5","500",')))
  assert.ok(records.some(line=>line.includes('"PERF10-'+(size-1)+'"')))
  assert.ok(!csv.includes('NOT-VISIBLE-FOREIGN'))
  console.log('PERF10-REPORT PASS '+JSON.stringify({size,loadMs,visibleRows:50,csvRows:records.length}))
}

// Observe native listeners in the isolated Chromium process without replacing
// EventTarget or changing the dispatch path used by the scanner.
async function listenerCounts(page) {
  const session=await page.context().newCDPSession(page)
  try {
    const {result}=await session.send('Runtime.evaluate',{expression:'window'})
    const {listeners}=await session.send('DOMDebugger.getEventListeners',{objectId:result.objectId,depth:1})
    return Object.fromEntries(['keydown','beforeprint','afterprint','online','offline'].map(type=>
      [type,listeners.filter(listener=>listener.type===type).length]))
  } finally {await session.detach()}
}

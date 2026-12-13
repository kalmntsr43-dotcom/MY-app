// Measure real input-to-render latency, not CSS duration or Playwright wait time.
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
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
}finally{
  const times=results.map(r=>r.ms).sort((a,b)=>a-b)
  const stats={count:times.length,within200:times.filter(x=>x<=200).length,median:times[Math.floor(times.length/2)],p95:times[Math.ceil(times.length*.95)-1],max:times.at(-1)}
  console.log('STAGE4-PERFORMANCE '+JSON.stringify(stats))
  await writeFile(join(process.env.DESIGN_BASELINE_DIR,'performance.json'),JSON.stringify({stats,results},null,2))
  await browser.close()
}
assert.equal(results.length,60)
assert.ok(results.filter(row=>row.ms<=200).length>=57,'At least 95% of local interactions must render within 200ms')

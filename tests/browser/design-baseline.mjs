// Discovery baseline: real UI, isolated browser storage, no production account or API.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const output = process.env.DESIGN_BASELINE_DIR
if (!output) throw new Error('DESIGN_BASELINE_DIR required')
await mkdir(output,{recursive:true})
const browser = await chromium.launch({headless:true})
const observations = []
try {
  const root = await browser.newContext({viewport:{width:390,height:844}})
  const rootPage = await root.newPage()
  const rootErrors = []
  rootPage.on('pageerror',e=>rootErrors.push(e.message))
  await rootPage.goto('http://127.0.0.1:4173/')
  // CI intentionally uses no cloud credentials. Fail closed, with a usable error.
  await rootPage.getByRole('heading',{name:'تعذر التحقق من الحساب',exact:true}).waitFor()
  await rootPage.getByRole('button',{name:'إعادة المحاولة',exact:true}).waitFor()
  await rootPage.screenshot({path:join(output,'root-unconfigured.png'),fullPage:true,animations:'disabled'})
  assert.deepEqual(rootErrors,[])
  await root.close()
  for (const [width,height] of [[320,740],[768,1024],[1440,900]]) {
    const context = await browser.newContext({viewport:{width,height},reducedMotion:'reduce'})
    const page = await context.newPage()
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://127.0.0.1:4173/tests/browser/')
    await page.waitForFunction(()=>typeof window.stage3Snapshot==='function')
    const initial = await page.evaluate(()=>window.stage3Snapshot())
    for (const [id,label] of [['home','الرئيسية'],['products','المنتجات'],['sales','البيع'],['purchases','الشراء'],['inventory','المخزون'],['returns','المرتجع'],['cash','الصندوق'],['debt','الديون'],['reports','التقارير']]) {
      await page.getByRole('link',{name:'اختبار '+label,exact:true}).click()
      await page.getByRole('heading',{level:1}).waitFor()
      await page.evaluate(()=>document.fonts.ready.then(()=>undefined))
      const measurement = await page.evaluate(()=>{
        const root = document.documentElement
        return {viewport:root.clientWidth,documentWidth:root.scrollWidth,overflow:Math.max(0,root.scrollWidth-root.clientWidth),heading:document.querySelector('h1')?.textContent?.trim(),direction:getComputedStyle(document.querySelector('main')??document.querySelector('.dashboard-page')??root).direction}
      })
      observations.push({id,width,...measurement})
      await page.screenshot({path:join(output,id+'-'+width+'.png'),fullPage:true,animations:'disabled'})
    }
    assert.deepEqual(await page.evaluate(()=>window.stage3Snapshot()),initial,'Discovery must not mutate seeded business records')
    assert.deepEqual(errors,[])
    await context.close()
  }
} finally {
  await writeFile(join(output,'measurements.json'),JSON.stringify(observations,null,2))
  await browser.close()
}
console.log('Design discovery baseline captured (measurements are observations, not visual acceptance).')

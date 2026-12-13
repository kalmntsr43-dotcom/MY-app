import { merchantViewports } from './merchant-viewports.mjs'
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
  for (const [width,height] of merchantViewports) {
    const context = await browser.newContext({viewport:{width,height},reducedMotion:'reduce'})
    const page = await context.newPage()
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://127.0.0.1:4173/tests/browser/')
    await page.waitForFunction(()=>typeof window.stage3Snapshot==='function')
    const initial = await page.evaluate(()=>window.stage3Snapshot())
    // Wait for the destination heading, not a heading left over from the previous route.
    const screens = [
      ['home','الرئيسية','متجر الاختبار المعزول'],
      ['products','المنتجات','المنتجات'],
      ['sales','البيع','البيع السريع'],
      ['purchases','الشراء','المشتريات والموردون'],
      ['inventory','المخزون','المخزون والجرد'],
      ['returns','المرتجع','المرتجعات والإلغاء'],
      ['cash','الصندوق','الصندوق'],
      ['debt','الديون','العملاء والديون'],
      ['reports','التقارير','التقارير'],
    ]
    for (const [id,label,title] of screens) {
      await page.getByRole('link',{name:'اختبار '+label,exact:true}).click()
      const heading = page.getByRole('heading',{level:1,name:title,exact:true})
      await heading.waitFor({state:'visible'})
      await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]') &&
        !Array.from(document.querySelectorAll('[role="status"]')).some(element =>
          /جار[ٍي]?\s*(?:تحميل|التحقق)/.test(element.textContent??'') ||
          /تحميل/.test(element.getAttribute('aria-label')??'')))
      await page.evaluate(async()=>{await document.fonts.ready; await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})
      assert.equal(await heading.innerText(),title,'Rendered screen must match screenshot identity')
      const measurement = await page.evaluate(()=>{
        const root = document.documentElement
        const start=document.querySelector('h1').closest('main') ?? document.querySelector('h1')
        const bodyTop=start.getBoundingClientRect().top+scrollY
        const entry=document.querySelector('.daily-gateway-list a, main input:not([type="hidden"])')
        return {height:innerHeight,contentHeight:Math.round(root.scrollHeight-bodyTop),
          firstControlOffset:entry ? Math.round(entry.getBoundingClientRect().top+scrollY-bodyTop) : null,
          viewport:root.clientWidth,documentWidth:root.scrollWidth,overflow:Math.max(0,root.scrollWidth-root.clientWidth),heading:document.querySelector('h1')?.textContent?.trim(),direction:getComputedStyle(document.querySelector('main')??document.querySelector('.dashboard-page')??root).direction}
      })
      assert.equal(measurement.heading,title,'Measured screen must match screenshot identity')
      if (id==='home') {
        const home = await page.evaluate(()=>{
          const list=document.querySelector('.daily-gateway-list')
          const links=[...list.querySelectorAll('a')].map(a=>a.getAttribute('href'))
          const descriptions=[...list.querySelectorAll('.daily-gateway-description')].map(el=>parseFloat(getComputedStyle(el).fontSize))
          const summaryHints=[...document.querySelectorAll('.home-summary-hint')].map(el=>parseFloat(getComputedStyle(el).fontSize))
          return {links,descriptions,summaryHints,lists:document.querySelectorAll('.daily-gateway-list').length}
        })
        assert.equal(home.lists,1)
        assert.deepEqual(home.links,['/pos','/debts#collect-payment','/debts#opening-debt','/cash#record-expense','/purchases#purchase-items','/returns#record-return','/cash#close-day','/inventory','/products','/pos?payment=credit','/reports'])
        assert.equal(home.descriptions.length,11)
        assert.ok(home.descriptions.every(size=>size>=14))
        assert.equal(home.summaryHints.length,3)
        assert.ok(home.summaryHints.every(size=>size>=14))
      }
      observations.push({id,width,...measurement})
      await page.screenshot({path:join(output,id+'-'+width+'.png'),fullPage:true,animations:'disabled'})
      assert.equal(await heading.isVisible(),true,'Screen must remain mounted after capture')
    }
    // Exercise actual home shortcuts, not just the fixture navigation.
    const shortcuts = [
      ['/pos','البيع السريع'],
      ['/pos?payment=credit','تسجيل بيع آجل'],
      ['/debts#collect-payment','العملاء والديون','collect-payment'],
      ['/cash#record-expense','الصندوق','record-expense'],
      ['/cash#close-day','الصندوق','close-day'],
      ['/purchases#purchase-items','المشتريات والموردون','purchase-items'],
      ['/returns#record-return','المرتجعات والإلغاء','record-return'],
      ['/products','المنتجات'],
      ['/inventory','المخزون والجرد'],
      ['/reports','التقارير'],
      ['/debts#opening-debt','العملاء والديون'],
    ]
    for (const [href,title,target] of shortcuts) {
      await page.getByRole('link',{name:'اختبار الرئيسية',exact:true}).click()
      await page.getByRole('heading',{level:1,name:'متجر الاختبار المعزول',exact:true}).waitFor()
      const link = page.locator('.daily-gateway-list').locator('a[href="'+href+'"]')
      await link.click()
      await page.getByRole('heading',{level:1,name:title,exact:true}).waitFor()
      if (href === '/debts#opening-debt') {
        const modal = page.getByRole('dialog', { name: 'إضافة دين مستقل' })
        await modal.waitFor()
        await modal.getByRole('button', { name: 'إلغاء' }).click()
        await modal.waitFor({state:'hidden'})
      }
      if (target) {
        await page.locator('#'+target).waitFor({state:'visible'})
        await page.waitForFunction(id => document.activeElement?.id === id,target)
      }
    }
    assert.deepEqual(await page.evaluate(()=>window.stage3Snapshot()),initial,'Discovery must not mutate seeded business records')
    assert.deepEqual(errors,[])
    await context.close()
  }
} finally {
  await writeFile(join(output,'measurements.json'),JSON.stringify(observations,null,2))
  await browser.close()
}
assert.equal(observations.length,merchantViewports.length * 9,'Every screen and width must be measured')
assert.deepEqual(observations.filter(item=>item.direction !== 'rtl'),[],'All tested screens must preserve RTL')
assert.deepEqual(observations.filter(item=>item.overflow > 0),[],'No document-level horizontal overflow at tested widths')
console.log('Design discovery baseline captured: 36 RTL and overflow checks; 44 actual home shortcut navigations; no business record mutations.')

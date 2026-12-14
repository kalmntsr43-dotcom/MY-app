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
    const context = await browser.newContext({viewport:{width,height},hasTouch:width<1024,isMobile:width<768,reducedMotion:'reduce'})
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
      ['settings','الإعدادات','الإعدادات'],
      ['employees','الموظفون','الموظفون'],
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
          const links=[...document.querySelectorAll('.daily-gateway a[data-operation]')].map(a=>a.getAttribute('href'))
          const descriptions=[...document.querySelectorAll('.daily-gateway .daily-gateway-description')].map(el=>parseFloat(getComputedStyle(el).fontSize))
          const summaryHints=[...document.querySelectorAll('.home-summary-hint')].map(el=>parseFloat(getComputedStyle(el).fontSize))
          const panels=[...document.querySelectorAll('.home-summary-panel .home-summary-row')]
          const sale=list.querySelector('[data-operation="sale"]')
          return {links,descriptions,summaryHints,lists:document.querySelectorAll('.daily-gateway-list').length,
            metricLabels:panels.map(el=>el.querySelector('.home-summary-label').textContent.trim()),
            summaryFirst:document.querySelector('.home-day').getBoundingClientRect().top < list.getBoundingClientRect().top,
            saleFullWidth:Math.abs(sale.getBoundingClientRect().width-list.getBoundingClientRect().width)<2,
            targetHeight:sale.getBoundingClientRect().height}
        })
        assert.equal(home.lists,1)
        assert.deepEqual(home.links,['/pos','/debts#opening-debt','/debts#collect-payment','/purchases#purchase-items','/cash#record-expense','/returns#record-return','/reports','/products','/inventory','/pos?payment=credit','/cash#close-day'])
        assert.equal(home.descriptions.length,9)
        assert.ok(home.descriptions.every(size=>size>=14))
        assert.equal(home.summaryHints.length,5)
        assert.deepEqual(home.metricLabels,['رصيد الصندوق الحالي','الربح التقديري اليوم','أصناف تحتاج متابعة','ديون العملاء'])
        assert.equal(home.summaryFirst,false)
        assert.equal(home.saleFullWidth,true)
        assert.ok(home.targetHeight>=44)
        assert.ok(home.summaryHints.every(size=>size>=14))
        // Exercise the rendered theme tokens, not just source strings.
        const themeChecks = await page.evaluate(() => {
          const root=document.documentElement
          const previous={dark:root.classList.contains('dark'),palette:root.dataset.palette}
          const probe=document.createElement('button')
          probe.className='bg-ds-action text-ds-on-action'
          probe.style.cssText='position:fixed;inset:0 auto auto 0;pointer-events:none;opacity:0'
          probe.style.setProperty('transition','none','important')
          probe.style.setProperty('animation','none','important')
          document.body.append(probe)
          const luminance=color=>{
            const channels=color.match(/[\d.]+/g)?.slice(0,3).map(Number)
            if(!color.startsWith('rgb')||channels?.length!==3) throw Error('Unexpected theme color '+color)
            const linear=channels.map(c=>{const x=c/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4})
            return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722
          }
          const results=[]
          for(const dark of [false,true]) for(const palette of ['emerald','ocean','violet','sapphire']){
            root.classList.toggle('dark',dark); root.dataset.palette=palette
            const style=getComputedStyle(probe)
            const a=luminance(style.color), b=luminance(style.backgroundColor)
            results.push({dark,palette,background:style.backgroundColor,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)})
          }
          probe.remove(); root.classList.toggle('dark',previous.dark)
          if(previous.palette===undefined) delete root.dataset.palette
          else root.dataset.palette=previous.palette
          return results
        })
        assert.equal(themeChecks.length,8)
        assert.ok(themeChecks.every(item=>item.ratio>=4.5),JSON.stringify(themeChecks))
        assert.deepEqual(themeChecks.map(item=>item.background),['rgb(23, 107, 101)','rgb(36, 87, 138)','rgb(101, 67, 138)','rgb(59, 92, 204)','rgb(138, 208, 183)','rgb(168, 210, 255)','rgb(215, 188, 250)','rgb(175, 192, 255)'],JSON.stringify(themeChecks))
        const ledger=page.locator('.home-day .day-ledger-art')
        await ledger.waitFor({state:'visible'})
        assert.equal(await ledger.getAttribute('aria-hidden'),'true')
        assert.equal(await page.locator('.home-day .day-wave').count(),0)
        assert.equal(await ledger.locator('.art-face').evaluate(el=>getComputedStyle(el).animationName),'none')
        const cells=await page.locator('.integrated-operations .daily-gateway-card').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().height))
        assert.equal(cells.length,6)
        assert.ok(cells.every(height=>height>=44),'Every daily operation keeps an accessible touch target')
        assert.ok(await page.locator('.integrated-operations .daily-gateway-card').evaluateAll(nodes=>nodes.every(el=>parseFloat(getComputedStyle(el).borderRadius)>=12 && parseFloat(getComputedStyle(el).borderTopWidth)>=3)))
        if(width===390){
          await page.emulateMedia({reducedMotion:'no-preference'})
          const art=ledger
          await art.scrollIntoViewIfNeeded()
          await page.waitForFunction(()=>document.querySelector('.home-day .day-ledger-art')?.hasAttribute('data-visible'))
          assert.equal(await art.locator('.art-face').evaluate(el=>getComputedStyle(el).animationDuration),'4s')
          await page.evaluate(()=>document.documentElement.dataset.motion='off')
          assert.equal(await art.locator('.art-face').evaluate(el=>getComputedStyle(el).animationName),'none')
          await page.evaluate(()=>document.documentElement.dataset.motion='on')
          await page.emulateMedia({reducedMotion:'reduce'})
        }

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
      const link = page.locator('.daily-gateway').locator('a[data-operation][href="'+href+'"]')
      if (!await link.isVisible()) await page.locator('.home-management summary').click()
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
assert.equal(observations.length,merchantViewports.length * 11,'Every screen and width must be measured')
assert.deepEqual(observations.filter(item=>item.direction !== 'rtl'),[],'All tested screens must preserve RTL')
assert.deepEqual(observations.filter(item=>item.overflow > 0),[],'No document-level horizontal overflow at tested widths')
console.log('Design discovery baseline captured: '+merchantViewports.length*11+' RTL and overflow checks; '+merchantViewports.length*11+' actual home shortcut navigations; no business record mutations.')

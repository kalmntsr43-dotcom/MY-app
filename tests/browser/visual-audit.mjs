import assert from 'node:assert/strict'
import { mkdir,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { measureContrast,reportContrast } from './visual-contrast.mjs'
const output=join(process.env.DESIGN_BASELINE_DIR,'visual-audit')
await mkdir(output,{recursive:true})
const {chromium}=await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const browser=await chromium.launch({headless:true})
const cases=[],captures=[]
try{
  for(const [width,height] of [[390,844],[1440,900]]){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'})
    const page=await context.newPage();const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.goto('http://127.0.0.1:4173/tests/browser/')
    await page.waitForFunction(()=>typeof window.stage3Snapshot==='function')
    const initial=await page.evaluate(()=>window.stage3Snapshot())
    for(const dark of [false,true]){
      for(const [id,label,title] of [
        ['home','الرئيسية','متجر الاختبار المعزول'],['products','المنتجات','المنتجات'],['sales','البيع','البيع السريع'],
        ['purchases','الشراء','المشتريات والموردون'],['inventory','المخزون','المخزون والجرد'],['returns','المرتجع','المرتجعات والإلغاء'],
        ['cash','الصندوق','الصندوق'],['debt','الديون','العملاء والديون'],['reports','التقارير','التقارير'],
        ['settings','الإعدادات','الإعدادات'],['employees','الموظفون','الموظفون'],['auth','الدخول','تسجيل الدخول']
      ]){
        await page.evaluate(dark=>{document.documentElement.classList.toggle('dark',dark);document.documentElement.dataset.palette='emerald'},dark)
        await page.getByRole('link',{name:'اختبار '+label,exact:true}).click()
        await page.getByRole('heading',{name:title,exact:true}).first().waitFor()
        await page.waitForFunction(()=>!document.querySelector('[aria-busy="true"]')&&![...document.querySelectorAll('[role="status"]')].some(e=>/جار[ٍي]?\s*(?:تحميل|التحقق)/.test(e.textContent||'')))
        await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})
        const file=id+'-'+width+'-'+(dark?'dark':'light')+'.png'
        await page.screenshot({path:join(output,file),fullPage:true,animations:'disabled'})
        const screen=await measureContrast(page)
        assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('dark')),dark)
        cases.push(...screen.map(row=>({...row,screen:id,dark,width})))
        const geometry=await page.evaluate(()=>({rtl:getComputedStyle(document.documentElement).direction,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}))
        captures.push({file,...geometry})
        assert.equal(geometry.rtl,'rtl');assert.equal(geometry.overflow,0,file)
        if(id==='products'){
          const barcode=page.locator('.products-barcode-panel')
          await barcode.locator('summary').click()
          assert.equal(await barcode.getAttribute('open'),'')
          await page.getByRole('button',{name:'باركود الحبة',exact:true}).waitFor()
          const expanded=await measureContrast(page)
          cases.push(...expanded.map(row=>({...row,screen:'products-barcode-open',dark,width})))
          const expandedFile='barcode-'+width+'-'+(dark?'dark':'light')+'.png'
          await page.screenshot({path:join(output,expandedFile),fullPage:true,animations:'disabled'})
          const expandedGeometry=await page.evaluate(()=>({rtl:getComputedStyle(document.documentElement).direction,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}))
          captures.push({file:expandedFile,...expandedGeometry})
          assert.equal(expandedGeometry.rtl,'rtl');assert.equal(expandedGeometry.overflow,0)
          await barcode.locator('summary').click()
        }
        if(id==='settings'){
          // Each detail screen is now opened explicitly. Keep contrast coverage
          // for the controls formerly visible on the single long page.
          const settingsSections=[
            ['appearance','المظهر والواجهة'],['shop','إدارة المحل'],['sale','البيع والكاشير'],['inventory','المخزون والجرد'],['print','الطباعة والأجهزة'],
            ['staff','الموظفون والصلاحيات'],['report','عرض التقارير'],['reminders','التذكيرات'],
            ['sync','المزامنة والاتصال'],['backup','النسخ والاستيراد'],['data','حماية البيانات'],
            ['account','الحساب والأمان']
          ]
          for(const [section,sectionLabel] of settingsSections){
            await page.getByRole('navigation',{name:'أقسام الإعدادات'}).getByRole('button',{name:sectionLabel,exact:true}).click()
            await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})
            const detailFile='settings-'+section+'-'+width+'-'+(dark?'dark':'light')+'.png'
            await page.screenshot({path:join(output,detailFile),fullPage:true,animations:'disabled'})
            const detail=await measureContrast(page)
            cases.push(...detail.map(row=>({...row,screen:'settings-'+section,dark,width})))
            const detailGeometry=await page.evaluate(()=>({rtl:getComputedStyle(document.documentElement).direction,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}))
            captures.push({file:detailFile,...detailGeometry})
            assert.equal(detailGeometry.rtl,'rtl');assert.equal(detailGeometry.overflow,0,detailFile)
            await page.getByRole('button',{name:'جميع الإعدادات',exact:true}).click()
          }
        }
      }
    }
    assert.deepEqual(await page.evaluate(()=>window.stage3Snapshot()),initial)
    assert.deepEqual(errors,[])
    await context.close()
  }
}finally{
  const report=reportContrast(cases)
  await writeFile(join(output,'contrast.json'),JSON.stringify({captures,...report,cases},null,2))
  console.log('VISUAL-AUDIT '+JSON.stringify({captures:captures.length,...report.totals,methods:report.methods,unresolvedReasons:report.unresolvedReasons}))
  for(const failure of report.failures.slice(0,70))console.log('VISUAL-FAIL '+JSON.stringify(failure))
  await browser.close()
}
assert.equal(captures.length,100)
const finalReport=reportContrast(cases)
assert.equal(finalReport.totals.fail,0,'Visual contrast below threshold')
assert.equal(finalReport.totals.unresolved,0,'Visual contrast unresolved')

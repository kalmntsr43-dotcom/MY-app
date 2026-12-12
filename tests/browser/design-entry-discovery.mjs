// Entry-screen discovery only: no account or network authentication is simulated.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const output = process.env.DESIGN_BASELINE_DIR
if (!output) throw new Error('DESIGN_BASELINE_DIR required')
const browser = await chromium.launch({headless:true})
const observations = []
try {
  for (const [width,height] of [[320,740],[768,1024],[1440,900]]) {
    const context = await browser.newContext({viewport:{width,height},reducedMotion:'reduce'})
    const external = []
    await context.route('**/*',route=>{
      if (new URL(route.request().url()).origin === 'http://127.0.0.1:4173') return route.continue()
      external.push(new URL(route.request().url()).origin)
      return route.abort()
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://127.0.0.1:4173/tests/browser/')
    await page.waitForFunction(()=>typeof window.stage3Snapshot==='function')
    const initial = await page.evaluate(()=>window.stage3Snapshot())
    const capture = async (id,title) => {
      await page.getByRole('heading',{level:1,name:title,exact:true}).waitFor()
      await page.evaluate(async()=>{await document.fonts.ready; await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})
      const measurement = await page.evaluate(()=>{
        const root=document.documentElement
        return {heading:document.querySelector('h1')?.textContent?.trim(),overflow:Math.max(0,root.scrollWidth-root.clientWidth),direction:getComputedStyle(document.querySelector('main')).direction}
      })
      assert.equal(measurement.heading,title)
      assert.equal(measurement.direction,'rtl')
      observations.push({id,width,...measurement})
      await page.screenshot({path:join(output,id+'-'+width+'.png'),fullPage:true,animations:'disabled'})
    }
    await page.getByRole('link',{name:'اختبار الدخول',exact:true}).click()
    await capture('auth-signin','تسجيل الدخول')
    const email=page.locator('input[autocomplete="email"]')
    const password=page.locator('input[autocomplete="current-password"]')
    await email.fill('invalid-email')
    assert.equal(await email.evaluate(input=>input.checkValidity()),false)
    await email.fill('discovery@example.invalid')
    await password.fill('isolated-test-only')
    await page.getByRole('button',{name:'إظهار كلمة المرور',exact:true}).click()
    assert.equal(await password.getAttribute('type'),'text')
    await page.getByRole('button',{name:'إخفاء كلمة المرور',exact:true}).click()
    assert.equal(await password.getAttribute('type'),'password')
    await page.getByRole('button',{name:'إنشاء حساب',exact:true}).click()
    await capture('auth-signup','إنشاء حساب المالك')
    const newPassword=page.locator('input[autocomplete="new-password"]')
    assert.equal(await newPassword.inputValue(),'')
    await newPassword.fill('short')
    assert.equal(await newPassword.evaluate(input=>input.checkValidity()),false)
    await page.getByRole('button',{name:'سجّل الدخول',exact:true}).click()
    await page.getByRole('button',{name:'نسيت كلمة المرور؟',exact:true}).click()
    await capture('auth-reset','استعادة كلمة المرور')
    assert.equal(await page.locator('input[type="password"]').count(),0)
    await page.getByRole('link',{name:'اختبار التهيئة',exact:true}).click()
    await capture('onboarding-default','لنجهّز محلك في خطوات بسيطة')
    const save=page.getByRole('button',{name:'حفظ المحل والدخول',exact:true})
    assert.equal(await save.isDisabled(),true)
    const activities=page.locator('fieldset button')
    assert.equal(await activities.count(),8)
    for(let i=0;i<8;i++){
      await activities.nth(i).click()
      assert.equal(await activities.nth(i).getAttribute('aria-pressed'),'true')
      assert.equal(await page.locator('fieldset button[aria-pressed="true"]').count(),1)
    }
    await activities.filter({hasText:/^مطعم/}).click()
    const name=page.getByLabel('اسم المطعم',{exact:true})
    const cash=page.getByLabel('رصيد الصندوق عند البداية (ر.ي)',{exact:false})
    await name.fill('مطعم الاختبار المعزول')
    await cash.fill('-1')
    assert.equal(await save.isDisabled(),true)
    await cash.fill('١٢٣٤')
    assert.equal(await save.isEnabled(),true)
    const draftKey='daftar-al-mahall:first-run-draft:v1'
    await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)||'{}').openingCash==='١٢٣٤',draftKey)
    const draft=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),draftKey)
    await capture('onboarding-restaurant','لنجهّز مطعمك في خطوات بسيطة')
    await page.reload()
    await page.getByRole('link',{name:'اختبار التهيئة',exact:true}).click()
    await page.getByRole('heading',{level:1,name:'لنجهّز مطعمك في خطوات بسيطة',exact:true}).waitFor()
    assert.equal(await name.inputValue(),'مطعم الاختبار المعزول')
    assert.equal(await cash.inputValue(),'١٢٣٤')
    const restored=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),draftKey)
    assert.equal(restored.storeId,draft.storeId)
    assert.equal(restored.idempotencyKey,draft.idempotencyKey)
    // No credentials are configured in this CI job: verify failure without a write.
    await save.click()
    await page.getByRole('alert').filter({hasText:'VITE_SUPABASE_URL'}).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.stage3Snapshot()),initial)
    assert.deepEqual(external,[],'No external request in unconfigured entry discovery')
    assert.deepEqual(errors,[])
    await context.close()
  }
} finally {
  await writeFile(join(output,'entry-measurements.json'),JSON.stringify(observations,null,2))
  await browser.close()
}
assert.equal(observations.length,15)
console.log('Entry discovery: 15 captures, form validation, eight activities, draft restoration, and refusal without credentials; no actual sign-in or account creation asserted.')

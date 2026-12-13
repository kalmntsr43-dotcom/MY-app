import { merchantViewports } from './merchant-viewports.mjs'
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
  for (const [width,height] of merchantViewports) {
    const context = await browser.newContext({viewport:{width,height},hasTouch:width<1024,isMobile:width<768,reducedMotion:'reduce'})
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
        const wizard=document.querySelector('.page-onboarding')
        const opening=wizard?.querySelector('input[inputmode="numeric"]')
        const submit=wizard?.querySelector('button.ui-button-primary')
        const offset=el=>el ? Math.round(el.getBoundingClientRect().top-wizard.getBoundingClientRect().top) : null
        return {height:innerHeight,openingOffset:offset(opening),submitOffset:offset(submit),heading:document.querySelector('h1')?.textContent?.trim(),overflow:Math.max(0,root.scrollWidth-root.clientWidth),direction:getComputedStyle(document.querySelector('main')).direction}
      })
      assert.equal(measurement.heading,title)
      assert.equal(measurement.direction,'rtl')
      observations.push({id,width,...measurement})
      // Under reduced motion avoid interrupting the compositor on focused form fields.
      // Preserve the full-page artifact and fail if a fresh frame also times out.
      const options={path:join(output,id+'-'+width+'.png'),fullPage:true,animations:'allow'}
      try {
        await page.screenshot(options)
      } catch (error) {
        if (error.name!=='TimeoutError') throw error
        console.warn('Retrying full-page capture after timeout',id,width)
        await page.getByRole('heading',{level:1,name:title,exact:true}).waitFor()
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)))
        await page.screenshot(options)
      }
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
    // Inspect rendered colors, not merely class names: the former broad CSS rule
    // painted all choices teal and made the labels hard to read.
    const inspectActivities = () => activities.evaluateAll(buttons => {
      function luminance(color) {
        const rgb = color.match(/[\d.]+/g)?.slice(0,3).map(Number)
        if (!rgb || rgb.length !== 3 || !color.startsWith('rgb')) throw new Error('Unexpected computed color: '+color)
        const linear = rgb.map(value => { const n=value/255; return n<=.04045?n/12.92:((n+.055)/1.055)**2.4 })
        return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722
      }
      const contrast = (fg,bg) => { const a=luminance(fg),b=luminance(bg); return (Math.max(a,b)+.05)/(Math.min(a,b)+.05) }
      return buttons.map(button => {
        const background = getComputedStyle(button).backgroundColor
        return {
          selected:button.getAttribute('aria-pressed')==='true',
          background,
          mark:Boolean(button.querySelector('.onboarding-activity-check')),
          contrasts:[...button.querySelectorAll('.onboarding-activity-title,.onboarding-activity-hint')].map(text=>contrast(getComputedStyle(text).color,background)),
        }
      })
    })
    for(let i=0;i<8;i++){
      await activities.nth(i).click()
      assert.equal(await activities.nth(i).getAttribute('aria-pressed'),'true')
      assert.equal(await page.locator('fieldset button[aria-pressed="true"]').count(),1)
      const visual = await inspectActivities()
      assert.equal(visual.filter(item=>item.mark).length,1)
      assert.ok(visual[i].mark && visual[i].selected)
      assert.ok(visual.every(item=>item.contrasts.length===2 && item.contrasts.every(value=>value>=4.5)), 'Activity text contrast must reach 4.5:1')
      assert.ok(visual.filter(item=>!item.selected).every(item=>item.background!==visual[i].background), 'Selected activity must have a distinct surface')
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
assert.equal(observations.length,merchantViewports.length * 5)
assert.deepEqual(observations.filter(item=>item.overflow>0),[],'No document overflow in entry screens')
console.log('Entry discovery: 20 captures, form validation, eight activities, draft restoration, and refusal without credentials; no actual sign-in or account creation asserted.')

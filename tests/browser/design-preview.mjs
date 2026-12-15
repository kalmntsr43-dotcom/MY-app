// This preview uses synthetic fixtures only. Never navigate to a hosted app.
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const {chromium}=await import(pathToFileURL(process.env.BROWSER_DRIVER))
const browser=await chromium.launch({channel:'chrome', headless:true})
const out=process.env.PREVIEW_OUT
const origin='http://127.0.0.1:4173'
await mkdir(out,{recursive:true})
const page=await browser.newPage({viewport:{width:390,height:844},locale:'ar-YE',reducedMotion:'reduce'})
page.setDefaultTimeout(8000)
await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
page.on('pageerror',error=>console.warn(error.message))
const nav='nav[aria-label="مسارات الاختبار"]'
async function route(path) {
  await page.locator(nav+' a[href="'+path+'"]').evaluate(link=>link.click())
  await page.waitForTimeout(300)
}
async function shot(name,width=390,height=844,dark=false) {
  await page.setViewportSize({width,height})
  await page.evaluate(async dark=>{
    document.documentElement.classList.toggle('dark',dark)
    window.scrollTo(0,0)
    await document.fonts.ready
  },dark)
  await page.waitForTimeout(200)
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
  console.log('VIEW',name,width,height,overflow)
  const bytes=await page.screenshot({path:join(out,name+'.jpg'),type:'jpeg',quality:69,animations:'disabled'})
  // Inline thumbnails keep review possible on clients without ZIP support.
  for(const part of bytes.toString('base64').match(/.{1,6000}/g)) console.log('THUMB/'+name+'/'+part)
}
try {
  await page.goto(origin+'/tests/browser/')
  await page.locator(nav).waitFor()
  await page.addStyleTag({content:nav+'{display:none!important}'})
  await route('/test-auth')
  await shot('auth')
  await shot('desk',1280,830)
  await shot('night',320,730,true)
  await shot('small',280,690)
  await page.getByRole('button',{name:'إنشاء حساب',exact:true}).click()
  await shot('join')
  for (const [path,name] of [['/test-onboarding','setup'],['/','home'],['/pos','sale'],['/products','catalog'],['/inventory','stock'],['/debts','debt'],['/purchases','buy'],['/cash','cash'],['/reports','reports'],['/returns','returns'],['/settings','settings'],['/employees','team']]) {
    await route(path)
    await shot(name)
  }
  await route('/test-picker')
  await shot('picker')
  await route('/test-bar')
  await shot('bar',280,700)
  await page.locator('.market-context').click()
  await shot('account')
  await page.keyboard.press('Escape')
  await route('/test-restaurant')
  await shot('restaurant')
  await page.goto(origin+'/tests/browser/pharmacy.html?layout=phone')
  await page.locator('.ph-hero').waitFor()
  await shot('pharmacy')
} finally {await browser.close()}

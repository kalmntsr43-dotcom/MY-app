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
async function shot(name,width=390,height=844,dark=false,keep=false) {
  await page.setViewportSize({width,height})
  await page.evaluate(async ({dark,keep})=>{
    document.documentElement.classList.toggle('dark',dark)
    if(!keep)window.scrollTo(0,0)
    await document.fonts.ready
  },{dark,keep})
  await page.waitForTimeout(200)
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
  console.log('VIEW',name,width,height,overflow)
  const bytes=await page.screenshot({path:join(out,name+'.jpg'),type:'jpeg',quality:69,animations:'disabled'})
  // Inline thumbnails keep review possible on clients without ZIP support.
  if (!['auth','account','home','reset','join','darkHome','settings','admin','pharmacy','sale','importer','queue','review','bigHome','chart','electronics','clothing','perfume','household','wholesale','mixed','settingsDark','cashDark','saleDesk','bar','restaurant','smallSale','picker','setup'].includes(name)) return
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
  await page.getByRole('button',{name:'سجّل الدخول',exact:true}).click()
  await page.locator('.auth-forgot').click()
  await shot('reset',320,720)
  for (const activity of ['electronics','clothing','perfume','household','wholesale','mixed']) {
    await route('/test-business/'+activity)
    await shot(activity,320,740)
  }
  for (const [path,name] of [['/test-onboarding','setup'],['/','home'],['/pos','sale'],['/products','catalog'],['/inventory','stock'],['/debts','debt'],['/purchases','buy'],['/cash','cash'],['/reports','reports'],['/returns','returns'],['/settings','settings'],['/employees','team']]) {
    await route(path)
    await shot(name)
  }
  await route('/purchases')
  await page.getByRole('button',{name:'استيراد فاتورة',exact:true}).click()
  const positionImport = () => page.locator('.invoice-workspace').evaluate(el=>el.scrollIntoView({block:'start'}))
  await positionImport()
  await shot('importer',390,844,false,true)
  const picked = page.waitForEvent('filechooser')
  await page.getByRole('button',{name:'ملفات متعددة',exact:true}).click()
  const csv = Buffer.from('الصنف,الباركود,الكمية,الوحدة,التكلفة,الإجمالي\nصنف المتصفح,987654321,2,حبة,100,200\n')
  await (await picked).setFiles(['الفاتورة الأولى.csv','الثانية.csv'].map(name=>({name,mimeType:'text/csv',buffer:csv})))
  await positionImport()
  await shot('queue',390,844,false,true)
  await page.getByRole('button',{name:'قراءة الفاتورة',exact:true}).click()
  await page.locator('.invoice-checks').waitFor()
  await positionImport()
  await shot('review',390,844,true,true)
  await route('/test-admin-guide')
  await shot('admin')
  await route('/reports')
  await page.getByRole('button',{name:'عرض الرسم',exact:true}).click()
  await page.getByRole('button',{name:'خطوط',exact:true}).click()
  await page.locator('#report-trends').evaluate(el=>el.scrollIntoView({block:'start'}))
  await shot('chart',390,844,true,true)
  await route('/')
  await shot('bigHome',1260,850)
  await shot('darkHome',375,790,true)
  await route('/pos')
  await shot('saleDesk',1200,768)
  await shot('smallSale',280,740,true)
  await route('/settings')
  await shot('settingsDark',320,740,true)
  await route('/cash')
  await shot('cashDark',375,805,true)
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
  await page.addStyleTag({content:'#root > nav{display:none!important}'})
  await shot('pharmacy')
  for(const [path,name] of [['/products','phList'],['/pos','phSale'],['/inventory','phLots'],['/reports','phReports']]) {
    await page.locator('#root > nav a[href="'+path+'"]').evaluate(link=>link.click())
    await shot(name)
  }
} finally {await browser.close()}

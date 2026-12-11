// Local-only browser acceptance: real unavailable provider, then intercepted
// authorize navigation to verify contract (NOT a successful Google login).
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
assert.equal(process.env.API_URL,'http://127.0.0.1:54321')
const {chromium}=await import(pathToFileURL(process.env.STAGE5_PLAYWRIGHT).href)
const browser=await chromium.launch({headless:true})
try{
 const page=await browser.newPage({viewport:{width:390,height:844}})
 page.setDefaultTimeout(20000)
 await page.goto('http://127.0.0.1:4175/')
 await page.getByRole('button',{name:'تسجيل الدخول عبر Google',exact:true}).click()
 await page.getByRole('alert').filter({hasText:'لم يُفعّل على الخادم بعد'}).waitFor()
 await page.getByRole('button',{name:'إنشاء حساب',exact:true}).click()
 await page.getByRole('button',{name:'إنشاء حساب عبر Google',exact:true}).waitFor()
 await page.route('**/auth/v1/settings',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({external:{google:true}})}))
 let requested=null
 await page.route('**/auth/v1/authorize?**',route=>{
  const u=new URL(route.request().url());requested={origin:u.origin,provider:u.searchParams.get('provider'),redirect:u.searchParams.get('redirect_to')};
  return route.fulfill({status:200,contentType:'text/plain',body:'isolated OAuth navigation intercepted'})
 })
 await page.getByRole('button',{name:'إنشاء حساب عبر Google',exact:true}).click()
 await page.getByText('isolated OAuth navigation intercepted').waitFor()
 assert.deepEqual(requested,{origin:process.env.API_URL,provider:'google',redirect:'http://127.0.0.1:4175'})
 console.log('PASS Stage 7: mobile Google sign-in/signup buttons, real disabled-provider refusal, and intercepted OAuth request contract; no external Google login asserted.')
}finally{await browser.close()}

// Isolated browser storage, using the same local runner and retail fixture as stage3.mjs.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4173/tests/browser/')
  await page.locator('nav a[href="/debts"]').click()
  const snapshot = () => page.evaluate(() => window.stage3Snapshot())
  await page.waitForFunction(() => typeof window.stage3Snapshot === 'function')
  await page.locator('.debt-accounts').getByRole('button', { name: 'إضافة دين' }).waitFor()
  const initial = await snapshot()
  const dialog = page.getByRole('dialog', { name: 'إضافة دين مستقل' })
  const party = dialog.getByLabel('اسم الشخص')
  const value = dialog.getByLabel('المبلغ · ر.ي')
  const save = dialog.getByRole('button', { name: 'حفظ الدين' })
  const open = page.getByRole('button', { name: 'إضافة دين', exact: true }).first()
  const originalOverflow = await page.evaluate(() => getComputedStyle(document.body).overflowY)
  await open.tap()
  await dialog.waitFor()
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflowY), 'hidden')
  assert.equal(await dialog.evaluate(element => getComputedStyle(element).overscrollBehaviorY), 'contain')
  await dialog.getByLabel('نوع الدين').selectOption('supplier')
  await party.selectOption('stage4-supplier')
  await value.fill('50')
  assert.match(await dialog.locator('.debt-preview').innerText(), /130/)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflowY), originalOverflow)
  assert.deepEqual(await snapshot(), initial)

  await page.locator('.debt-accounts').getByRole('button', { name: 'إضافة دين' }).tap()
  await page.waitForFunction(() => document.querySelector('#opening-debt select:nth-of-type(1)') &&
    document.querySelectorAll('#opening-debt select')[1].value === 'stage4-customer')
  await value.fill('0')
  assert.equal(await save.isDisabled(), true)
  await value.fill('25')
  const debtNote='ملاحظة E13 <اختبار> & حفظ'
  await dialog.getByLabel('ملاحظة الدين (اختيارية)').fill(debtNote)
  assert.match(await dialog.locator('.debt-preview').innerText(), /125/)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.evaluate(() => {
    document.documentElement.classList.add('dark')
    document.documentElement.dataset.textSize = 'large'
  })
  assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth))
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflowY), 'hidden')
  await save.evaluate(button => { button.click(); button.click() })
  await dialog.getByRole('status').filter({ hasText: 'تم تسجيل الدين' }).waitFor()
  const after = await snapshot()
  assert.equal(after.customer.balance, 125)
  for (const key of ['sales', 'purchases', 'product', 'movements', 'supplier', 'payments', 'cash', 'cashMovements']) {
    assert.deepEqual(after[key], initial[key], key)
  }
  await page.reload()
  await page.waitForFunction(() => typeof window.stage3Snapshot === 'function')
  assert.equal((await snapshot()).customer.balance, 125)
  // The fixture uses MemoryRouter, so reload returns to /pos.
  await page.locator('nav a[href="/debts"]').click()
  await page.locator('#collect-payment').getByLabel('العميل',{exact:true}).selectOption('stage4-customer')
  await page.getByText(debtNote,{exact:true}).waitFor()
  const popupPromise=page.waitForEvent('popup')
  await page.getByRole('button',{name:'طباعة كشف الحساب',exact:true}).click()
  const popup=await popupPromise
  await popup.locator('tbody').getByText(debtNote,{exact:false}).waitFor()
  assert.equal(await popup.locator('tbody اختبار').count(),0,'Note must be text, never HTML')
  await popup.close()
  // Observe actual canvas rendering and the actual PDF file, without opening
  // an external share destination or relying on PDF text extraction (raster PDF).
  await page.evaluate(()=>{
    window.e13PdfText=[]
    const original=CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){window.e13PdfText.push(text);return original.call(this,text,...args)}
    Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true})
    Object.defineProperty(navigator,'share',{configurable:true,value:async ({files})=>{
      const bytes=new Uint8Array(await files[0].arrayBuffer())
      window.e13PdfHeader=new TextDecoder().decode(bytes.slice(0,8))
      window.e13PdfSize=bytes.length
    }})
  })
  await page.getByRole('button',{name:'مشاركة كشف PDF',exact:true}).click()
  await page.waitForFunction(()=>window.e13PdfHeader==='%PDF-1.4')
  assert.ok(await page.evaluate(note=>window.e13PdfText.some(text=>text.includes(note)),debtNote))
  assert.ok(await page.evaluate(()=>window.e13PdfSize>1000))
  console.log('PASS E13: actual debt form, persisted note, statement, escaped print and rendered PDF content.')
  assert.deepEqual(errors, [])
  console.log('Independent debt preview, cancellation, contact selection, duplicate save, balances and reload passed.')
} finally {
  await browser.close()
}

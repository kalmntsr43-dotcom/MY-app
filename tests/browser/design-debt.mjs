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
  assert.deepEqual(errors, [])
  console.log('Independent debt preview, cancellation, contact selection, duplicate save, balances and reload passed.')
} finally {
  await browser.close()
}

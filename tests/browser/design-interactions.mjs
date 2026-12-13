// Run against the local isolated fixture with the same Playwright path as stage3.mjs.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 844 }, hasTouch: true })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4173/tests/browser/')
  const snapshot = () => page.evaluate(() => window.stage3Snapshot())
  const navigate = path => page.locator('nav a[href="' + path + '"]').click()

  // Seed through the sale UI so the chart must read the persisted amount.
  await page.getByLabel('بحث المنتجات بالاسم أو الباركود').fill('987654321')
  await page.getByRole('button', { name: 'إضافة صنف المتصفح إلى السلة' }).click()
  const beforeCheckout = await snapshot()
  const paymentDialog = page.getByRole('dialog', { name: 'إتمام البيع', exact: true })
  assert.equal(await paymentDialog.count(), 0, 'Payment options must be hidden during item selection')
  await page.getByRole('button', { name: 'إتمام البيع', exact: true }).click()
  await paymentDialog.waitFor()
  assert.deepEqual(await snapshot(), beforeCheckout, 'Opening payment must not change the invoice, cash or stock')
  await paymentDialog.getByRole('button', { name: 'رجوع', exact: true }).click()
  await paymentDialog.waitFor({ state: 'detached' })
  assert.deepEqual(await snapshot(), beforeCheckout, 'Closing payment must not execute a sale')
  await page.getByRole('button', { name: 'إتمام البيع', exact: true }).click()
  await paymentDialog.getByRole('button', { name: 'نقداً', exact: true }).click()
  await paymentDialog.getByRole('button', { name: 'إتمام البيع وحفظ الفاتورة', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'تم حفظ الفاتورة' }).waitFor()
  const saved = await snapshot()
  assert.equal(saved.sales.length, 1)
  assert.equal(saved.sales[0].total, 150)

  await navigate('/')
  const firstHint = page.locator('.daily-gateway-row .daily-gateway-description').first()
  assert.ok(await firstHint.evaluate(el => el.offsetHeight > 1))
  await page.getByRole('button', { name: 'إخفاء الشرح' }).tap()
  assert.equal(await firstHint.evaluate(el => el.offsetHeight), 1)
  await page.getByRole('button', { name: 'عرض الشرح' }).tap()
  assert.ok(await firstHint.evaluate(el => el.offsetHeight > 1))
  assert.match(await page.locator('.home-summary-value').first().innerText(), /150|١٥٠/)

  await navigate('/reports')
  await page.getByRole('button', { name: '7 أيام', exact: true }).click()
  const chart = page.locator('svg[role="slider"][aria-valuemax="6"]')
  await chart.waitFor()
  await page.evaluate(() => document.fonts.ready)
  const sales = page.locator('.trend-readout strong').first()
  const period = page.getByLabel('اختر فترة الرسم')
  await chart.tap({ position: { x: 90, y: 120 } })
  await page.locator('.trend-breakdown').waitFor()
  const tapped = Number(await chart.getAttribute('aria-valuenow'))
  assert.ok(tapped > 0 && tapped < 6)
  await chart.press('ArrowLeft')
  assert.equal(await period.inputValue(), String(tapped + 1))
  await chart.press('Home')
  assert.equal(await period.inputValue(), '0')
  assert.doesNotMatch(await sales.innerText(), /150|١٥٠/)
  await chart.press('End')
  assert.equal(await period.inputValue(), '6')
  assert.match(await sales.innerText(), /150|١٥٠/)
  await chart.press('Escape')
  assert.equal(await page.locator('.trend-breakdown').count(), 0)
  await page.getByRole('button', { name: 'إعدادات التقرير' }).tap()
  await page.getByLabel('عرض التفاصيل المالية والمخزون المتقدمة').check()
  await page.locator('.report-bar summary').first().tap()
  await page.locator('.report-bar[open] > p').first().waitFor()

  await page.setViewportSize({ width: 320, height: 740 })
  await page.evaluate(() => {
    document.documentElement.classList.add('dark')
    document.documentElement.dataset.motion = 'off'
    document.documentElement.dataset.textSize = 'large'
  })
  await page.waitForFunction(() => {
    const svg = document.querySelector('.report-trend-svg')
    return Math.abs(svg.viewBox.baseVal.width - svg.getBoundingClientRect().width) < 1
  })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  assert.equal(await chart.locator('polyline').first().evaluate(el => getComputedStyle(el).animationName), 'none')
  assert.deepEqual(await snapshot(), saved)
  assert.deepEqual(errors, [])
  console.log('Mobile hints, saved sale, report touch and RTL keyboard selection, dark large text and reduced motion passed.')
} finally {
  await browser.close()
}

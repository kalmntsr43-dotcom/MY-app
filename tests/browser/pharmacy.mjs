import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const browser = await chromium.launch({ headless: true })
try {
  const times = []
  for (const [width, layout, dark] of [
    [320, 'phone', false],
    [390, 'phone', true],
    [768, 'desktop', false],
    [1366, 'desktop', true],
    [1200, 'phone', false],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(8000)
    await page.goto('http://127.0.0.1:4173/tests/browser/pharmacy.html?layout=' + layout)
    await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark)
    await page.locator('.ph-hero').waitFor()
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.locator('.ph').evaluate((el) => getComputedStyle(el).direction), 'rtl')
    assert.equal(
      await page.locator('.ph-eyebrow svg').evaluate((el) => getComputedStyle(el).animationName),
      'none',
    )
    assert.equal(await page.locator('.ph-bars button').count(), 7)
    assert.equal(await page.locator('.ph-home-metrics a').count(), 4)
    assert.deepEqual(await page.locator('.ph-home-metrics strong').allTextContents(), ['0','0','—','—'])
    assert.equal(await page.locator('.ph-home-sale').getAttribute('href'), '/pos')
    assert.equal(await page.locator('.ph-trend-line').count(), 1)
    if (width === 390) {
      await page.evaluate(async()=>{const {saveExpiryNoticeDays}=await import('/src/components/pharmacyExpiryPreference.ts');saveExpiryNoticeDays('pharmacy-fixture',60)})
      const expiry=page.locator('.ph-home-metrics a[data-tone="expiry"]')
      await expiry.getByText(/60 يوماً/).waitFor()
      assert.equal(await expiry.getAttribute('href'),'/inventory?filter=60')
      assert.equal(await expiry.locator('strong').innerText(),'—','Unverified stock stays unknown')
      assert.equal(await page.locator('.ph-actions a').filter({hasText:'الصلاحية'}).getAttribute('href'),'/inventory?filter=60')
      await page.reload()
      await page.locator('.ph-home-metrics a[data-tone="expiry"]').getByText(/60 يوماً/).waitFor()
      assert.equal(await page.locator('.ph-home-metrics a[data-tone="danger"]').getAttribute('href'),'/inventory?filter=expired')
      await page.evaluate(async()=>{const {saveExpiryNoticeDays}=await import('/src/components/pharmacyExpiryPreference.ts');saveExpiryNoticeDays('pharmacy-fixture',30)})
      await expiry.getByText(/30 يوماً/).waitFor()
    }
    await page.locator('.ph-bars button').first().click()
    assert.equal(await page.locator('.ph-bars button').first().getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('.ph-bars button').last().getAttribute('aria-pressed'), 'false')
    const layoutCheck = await page.evaluate(() => {
      const hero=document.querySelector('.ph-hero'), metrics=document.querySelector('.ph-home-metrics'), sale=document.querySelector('.ph-home-sale'), actions=document.querySelector('.ph-actions')
      return hero.getBoundingClientRect().bottom <= metrics.getBoundingClientRect().top &&
        metrics.getBoundingClientRect().bottom <= sale.getBoundingClientRect().top &&
        sale.getBoundingClientRect().bottom <= actions.getBoundingClientRect().top &&
        Math.abs(sale.getBoundingClientRect().width - metrics.getBoundingClientRect().width)<2
    })
    assert.ok(layoutCheck,'Approved dashboard order and full-width quick sale')
    for (const route of ['/', '/products', '/purchases', '/pos', '/inventory', '/returns', '/reports']) {
      await page
        .locator('nav a')
        .filter({ hasText: new RegExp('^' + route + '$') })
        .click()
      if (route === '/products') {
        await page.getByLabel('الاسم التجاري', { exact: true }).fill('صنف اختبار')
        await page.getByLabel('سعر الوحدة الأساسية', { exact: true }).fill('٧٠')
        await page.getByRole('button', { name: 'حفظ الصنف' }).click()
        await page.getByText(/حُفظ التعريف/).waitFor()
        await page.getByText(/دليل الأصناف · 1/).waitFor()
        await page
          .locator('input[type=file]')
          .setInputFiles({
            name: 'test.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from('الاسم التجاري,سعر الوحدة الأساسية\nصنف اختبار,70'),
          })
        await page.locator('summary').filter({ hasText: 'استيراد' }).click()
        await page.getByText('الصنف أو الباركود مكرر').waitFor()
        assert.equal(await page.getByRole('button', { name: /تأكيد استيراد/ }).isDisabled(), true)
      }
      if (route === '/pos') {
        await page.getByText('صنف اختبار', { exact: true }).click()
        assert.equal(await page.getByRole('button', { name: /إتمام البيع/ }).isDisabled(), true)
        await page.getByText(/التخصيص متوقف/).waitFor()
        const elapsed = await page.locator('input[type=search]').evaluate(async (el) => {
          const start = performance.now()
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'غير موجود')
          el.dispatchEvent(new Event('input', { bubbles: true }))
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return performance.now() - start
        })
        await page.getByText(/لا توجد نتائج/).waitFor()
        times.push(elapsed)
      }
      const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(excess <= 1, route + ' overflow ' + excess + ' at ' + width)
      if (process.env.PHARMACY_SHOTS && (width === 320 || width === 1366))
        await page.screenshot({
          path: process.env.PHARMACY_SHOTS + '/' + width + '-' + route.slice(1) + '.png',
        })
    }
    await page.reload()
    await page.locator('.ph-hero').waitFor()
    await page.getByText('إضافة صنف', { exact: true }).click()
    await page.getByText(/دليل الأصناف · 1/).waitFor()
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Pharmacy browser local search to next two frames (ms)', times)
  assert.ok(Math.max(...times) < 200)
} finally {
  await browser.close()
}

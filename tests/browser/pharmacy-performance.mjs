// Run with the Stage 3 Playwright runner and an isolated Vite server on port 4173.
// Start on dispatch, wait for the exact result in the DOM and the next animation frame.
import { pathToFileURL } from 'node:url'
const { chromium } = await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
import assert from 'node:assert/strict'
const b = await chromium.launch({ headless: true })
try {
  for (const [width, layout] of [
    [390, 'phone'],
    [1366, 'desktop'],
  ]) {
    const p = await b.newPage({ viewport: { width, height: 860 } })
    p.setDefaultTimeout(20000)
    await p.goto('http://127.0.0.1:4173/tests/browser/pharmacy.html?layout=' + layout)
    await p.locator('.ph-hero').waitFor()
    await p.evaluate(async () => {
      const { db } = await import('/src/data/db.ts')
      const { definition } = await import('/src/domain/pharmacy.ts')
      const createdAt = new Date().toISOString()
      const storeId = 'pharmacy-fixture'
      const base = definition({ name: 'اختبار', price: '1', category: 'عام' })
      await db.products.bulkAdd(
        Array.from({ length: 5000 }, (_, i) => ({
          ...base,
          name: 'اختبار ' + i,
          storeId,
          id: crypto.randomUUID(),
          createdAt,
          updatedAt: createdAt,
        })),
      )
    })
    await p.getByRole('link', { name: 'بيع سريع' }).click()
    await p.locator('.ph-scroll button').first().waitFor()
    const times = []
    for (let i = 0; i < 30; i++) {
      const query = 'اختبار ' + (4100 + i)
      const ms = await p.locator('input[type=search]').evaluate(async (el, q) => {
        const start = performance.now()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, q)
        el.dispatchEvent(new Event('input', { bubbles: true }))
        while (document.querySelector('.ph-scroll button b')?.textContent !== q) {
          if (performance.now() - start > 3000) throw Error('timed out rendering ' + q)
          await new Promise((r) => requestAnimationFrame(r))
        }
        await new Promise((r) => requestAnimationFrame(r))
        return performance.now() - start
      }, query)
      times.push(ms)
    }
    times.sort((a, b) => a - b)
    assert.equal(times.length, 30)
    console.log(
      JSON.stringify({
        width,
        products: 5000,
        runs: times.length,
        median: times[15],
        p95: times[28],
        max: times[29],
        under200: times.filter((x) => x <= 200).length,
      }),
    )
    assert.ok(times[28] <= 200, 'Pharmacy search p95 exceeds 200ms')
    await p.close()
  }
} finally {
  await b.close()
}

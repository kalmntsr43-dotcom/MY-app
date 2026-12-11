import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const browser = await chromium.launch({ headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  try {
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:4173/tests/browser/')
  const snapshot = () => page.evaluate(() => window.stage3Snapshot())
  const waitQuantity = async quantity => {
    for (let i = 0; i < 150; i++) {
      const observed = await snapshot()
      if (observed.product.quantity === quantity) return
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.equal((await snapshot()).product.quantity, quantity, 'Persisted stock quantity')
  }
  await page.getByLabel('بحث المنتجات بالاسم أو الباركود').fill('987654321')
  await page.getByRole('button', { name: 'إضافة صنف المتصفح إلى السلة' }).click()
  await page.getByLabel('كمية صنف المتصفح').fill('2')
  const submit = page.getByRole('button', { name: 'إتمام البيع وحفظ الفاتورة' })
  await submit.evaluate(button => { button.click(); button.click() })
  await page.getByRole('status').filter({ hasText: 'تم حفظ الفاتورة' }).waitFor()
  await page.getByRole('button', { name: 'طباعة / حفظ PDF' }).waitFor()
  await waitQuantity(3)
  let state = await snapshot()
  assert.equal(state.sales.length, 1)
  assert.equal(state.sales[0].total, 300)
  assert.equal(state.cash.balance, 1300)
  await page.getByRole('link', { name: 'اختبار الشراء' }).click()
  await page.locator('select').filter({ has: page.locator('option[value="stage3-product"]') }).selectOption('stage3-product')
  await page.getByLabel('الكمية', { exact: true }).fill('2')
  await page.getByLabel('تكلفة وحدة الشراء').fill('100')
  await page.getByRole('button', { name: 'إضافة الصنف', exact: true }).click()
  await page.getByRole('button', { name: 'حفظ فاتورة الشراء وتحديث المخزون' }).click()
  await waitQuantity(5)
  await page.getByRole('button', { name: 'حفظ فاتورة الشراء وتحديث المخزون' }).waitFor()
  state = await snapshot()
  assert.equal(state.purchases.length, 1)
  assert.equal(state.cash.balance, 1100)
  await page.getByRole('link', { name: 'اختبار المخزون' }).click()
  const inventorySelect = page.locator('select').filter({ has: page.locator('option[value="stage3-product"]') })
  await page.getByRole('heading', { name: 'اختيار صنف للجرد أو التلف' }).waitFor()
  await inventorySelect.selectOption('stage3-product')
  // Wait for the controlled React state and the resulting stock reload.
  for (let i = 0; i < 20; i++) {
    if (await inventorySelect.inputValue() === 'stage3-product' && await page.getByPlaceholder('الكمية الفعلية').inputValue() === '5') break
    await inventorySelect.selectOption('')
    await inventorySelect.selectOption('stage3-product')
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.equal(await inventorySelect.inputValue(), 'stage3-product')
  assert.equal(await page.getByPlaceholder('الكمية الفعلية').inputValue(), '5')
  await page.getByPlaceholder('الكمية الفعلية').fill('4')
  await page.getByRole('button', { name: 'حفظ الجرد' }).click()
  await page.getByRole('status').filter({ hasText: 'فرق الجرد:' }).waitFor()
  await waitQuantity(4)
  assert.equal((await snapshot()).movements.filter(m => m.type === 'count').length, 1)
  await page.getByRole('button', { name: 'حفظ الجرد' }).waitFor()
  await page.getByPlaceholder('الكمية التالفة').fill('1')
  await page.getByRole('button', { name: 'تسجيل التلف' }).click()
  await page.getByRole('status').filter({ hasText: 'تم تسجيل التلف وتحديث المخزون' }).waitFor()
  await waitQuantity(3)
  assert.equal((await snapshot()).movements.filter(m => m.type === 'damage').length, 1)
  await page.getByRole('link', { name: 'اختبار المرتجع' }).click()
  await page.locator('select').filter({ has: page.locator('option[value="' + state.sales[0].id + '"]') }).selectOption(state.sales[0].id)
  await page.locator('select').filter({ has: page.getByText('اختر سطر البيع المرتجع', { exact: true }) }).selectOption('0')
  await page.getByLabel('كمية مرتجع البيع').fill('1')
  await page.getByRole('button', { name: 'مرتجع بيع', exact: true }).click()
  await waitQuantity(4)
  state = await snapshot()
  assert.equal(state.product.quantity, 4)
  assert.equal(state.returns.length, 1)
  assert.equal(state.cash.balance, 950)
  assert.equal(state.product.stockValue, 400)
  assert.equal(state.movements.reduce((sum, move) => sum + move.quantityChange, 5), 4)
  await page.reload()
  await page.waitForFunction(() => typeof window.stage3Snapshot === 'function')
  assert.equal((await snapshot()).product.quantity, 4)
  assert.equal((await snapshot()).sales.length, 1)
  assert.deepEqual(errors, [])
  } catch (error) {
    console.error('Browser fixture diagnostics:', await page.locator('body').innerText().catch(() => ''), await page.evaluate(() => window.stage3Snapshot?.()).catch(() => null))
    throw error
  }
  await context.close()
  console.log('Stage 3 browser journey passed: actual screens, duplicate click, receipts, purchase, count, damage, return, reload and IndexedDB reconciliation.')
} finally { await browser.close() }

// Disposable local DB only. Run Vite on 4174 with VITE_SUPABASE_URL=http://127.0.0.1:55439
// and a dummy anon key. Supply STAGE3_PLAYWRIGHT and PHARMACY_PG paths to the isolated
// Playwright and pg module entries. Only transport and the synthetic Auth session are test doubles.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
assert.match(process.env.PGDATABASE || '', /^pharmacy_test_[a-z0-9_]+$/)
assert.match(process.env.PGHOST || '', /^(127\.0\.0\.1$|\/)/)
const { chromium } = await import(pathToFileURL(process.env.STAGE3_PLAYWRIGHT).href)
const { default: pg } = await import(pathToFileURL(process.env.PHARMACY_PG).href)
const db = new pg.Client()
await db.connect()
const {
  rows: [target],
} = await db.query('select inet_server_addr() as addr,current_database() as name')
assert.ok((target.addr === null || target.addr === '127.0.0.1') && target.name === process.env.PGDATABASE)
const id = crypto.randomUUID()
const rpc = async (sql) => (await db.query(sql)).rows[0]
await db.query('insert into auth.users(id,email,created_at,updated_at) values($1,$2,now(),now())', [
  id,
  id + '@example.test',
])
await db.query('set role authenticated')
await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
const { store } = await rpc(
  "select public.create_store_for_current_user('صيدلية اختبار','pharmacy',true) store",
)
await db.query(
  "select public.apply_cash_opening_sync_event($1,'ph-cash-start',gen_random_uuid(),10000,(now() at time zone 'Asia/Aden')::date)",
  [store],
)
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1200, height: 890 } })
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message))
page.setDefaultTimeout(7500)
await page.addInitScript(
  (id) =>
    localStorage.setItem(
      'sb-127-auth-token',
      JSON.stringify({
        access_token: 'local-only',
        refresh_token: 'local',
        expires_at: Math.trunc(Date.now() / 1000) + 9000,
        user: { id },
      }),
    ),
  id,
)
let drop = false
await page.route('http://127.0.0.1:55439/**', async (route) => {
  const req = route.request()
  const name = req.url().split('/').pop()
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
  const args = req.postDataJSON()
  const entries = Object.entries(args)
  assert(
    [
      'current_store_role',
      'read_store_changes',
      'pharmacy_snapshot',
      'pharmacy_commit',
      'apply_catalog_sync_event',
    ].includes(name),
  )
  assert(entries.every(([k]) => /^p_[a-z_]+$/.test(k)))
  try {
    const res = await db.query(
      'select public.' + name + '(' + entries.map(([k], i) => k + '=> $' + (i + 1)).join(',') + ') as val',
      entries.map(([, v]) => v),
    )

    if (name === 'pharmacy_commit' && drop) {
      drop = false
      return route.abort()
    }
    await route.fulfill({ headers, body: JSON.stringify(res.rows[0].val), contentType: 'application/json' })
  } catch (e) {
    console.log('RPC ERROR', e.message, e.where)
    await route.fulfill({ status: 400, headers, json: { message: e.message, code: e.code } })
  }
})
const text = (t) => page.getByText(t, { exact: true }).first()
const field = (t) => page.getByLabel(t, { exact: true }).first()
const go = (route) =>
  page
    .locator('nav a')
    .filter({ hasText: new RegExp('^' + route + '$') })
    .click()
try {
  await page.goto('http://127.0.0.1:4174/tests/browser/pharmacy.html?store=' + store + '&owner=' + id)
  await page.getByText('تاريخ الخادم').waitFor()
  await go('/products')
  await field('الاسم التجاري').fill('منتج اختبار')
  await page.getByLabel('التصنيف').selectOption('عام')
  await field('سعر الوحدة الأساسية').fill('100')
  await text('حفظ الصنف').click()
  await page.getByText('حُفظ التعريف').waitFor()
  await go('/purchases')
  await page.getByText('منتج اختبار').first().click()
  await page.getByLabel(/تكلفة الوحدة/).fill('50')
  await field('الكمية').fill('10')
  await field('رقم التشغيلة').fill('T1')
  await field('الصلاحية').fill('2098-09-30')
  await text('إضافة للفاتورة').click()
  await field('رقم فاتورة المورد').fill('P1')
  await text('إضافة مورد').click()
  await page.getByPlaceholder('الاسم', { exact: true }).fill('مورد اختبار')
  await text('حفظ الاسم').click()
  await page.getByRole('button', { name: /تأكيد التوريد/ }).click()
  await page.getByText('أكّد الخادم').waitFor()
  await go('/pos')
  await text('منتج اختبار').click()
  await text('إضافة للفاتورة').click()
  drop = true
  await page.getByRole('button', { name: /إتمام البيع/ }).click()
  await page.getByText('التحقق وإعادة المحاولة بالمفتاح الأصلي').waitFor()
  await page.reload()
  await go('/pos')
  await page.getByText('التحقق وإعادة المحاولة بالمفتاح الأصلي').click()
  await page.getByText('طباعة الفاتورة').waitFor()
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByText('طباعة الفاتورة').click()])
  await popup.getByText('منتج اختبار', { exact: false }).waitFor()
  await popup.close()
  await go('/')
  await page.getByText('9,600 ر.ي').waitFor()
  await db.query('reset role')
  assert.equal(
    (await db.query('select count(*) from public.sales where store_id=$1', [store])).rows[0].count,
    '1',
  )
  await db.query('set role authenticated')
  await go('/returns')
  await page.locator('summary').first().click()
  await page.getByLabel('الكمية بالوحدة الأساسية').fill('1')
  await field('سبب الإجراء').fill('اختبار')
  await page.getByRole('button', { name: /تأكيد مرتجع/ }).click()
  await page.getByText('لا توجد أسطر').waitFor()
  await go('/inventory')
  await page.getByText('محجوزة ·', { exact: false }).waitFor()
  await db.query('reset role')
  const final = await db.query(
    'select status, quantity::int from private.pharmacy_lots where store_id=$1 order by status',
    [store],
  )
  assert.deepEqual(final.rows, [
    { status: 'active', quantity: 9 },
    { status: 'held', quantity: 1 },
  ])
  console.log(
    'Pharmacy SQL browser journey passed, including replay after dropped response and return quarantine.',
  )
} catch (e) {
  console.log('FAIL', e.message, await page.locator('body').innerText())
  process.exitCode = 1
}
await db.end()
await browser.close()

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'

assert.equal(process.env.API_URL, 'http://127.0.0.1:54321', 'local API only')
assert.ok(process.env.SERVICE_ROLE_KEY, 'local service role key required')
const admin = createClient(process.env.API_URL, process.env.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const email = 'stage5-' + randomUUID() + '@example.test'
const password = randomUUID() + randomUUID()
const { error: userError } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
if (userError) throw userError

const { chromium } = await import(pathToFileURL(process.env.STAGE5_PLAYWRIGHT).href)
const browser = await chromium.launch({ headless: true })
const store = randomUUID()
const expenseKey = randomUUID()
const contexts = []
try {
  const createDevice = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    contexts.push(context)
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    await page.goto('http://127.0.0.1:4175/tests/browser/stage5.html')
    await page.waitForFunction(() => Boolean(window.stage5))
    await page.evaluate(({ email, password }) => window.stage5.signIn(email, password), { email, password })
    return { context, page }
  }
  const a = await createDevice()
  const b = await createDevice()
  const state = device => device.page.evaluate(id => window.stage5.state(id), store)
  const sync = async device => {
    try {
      return await device.page.evaluate(id => window.stage5.sync(id), store)
    } catch (error) {
      const snapshot = await state(device)
      console.log('Stage 5 sync diagnostic (isolated synthetic records only):',
        JSON.stringify(snapshot.outbox.map(({ eventType, status, attempts, nextAttemptAt, failureCategory, lastError }) =>
          ({ eventType, status, attempts, nextAttemptAt, failureCategory, lastError }))))
      throw error
    }
  }
  await a.page.evaluate(({ store, key }) => window.stage5.link(store, key), { store, key: randomUUID() })
  await a.page.evaluate(id => window.stage5.hydrate(id), store)
  // Honor actual retry backoff instead of forcing a fresh idempotency key.
  const waitForRetry = async (device, key) => {
    const retryDeadline = Date.now() + 20000
    let eligible = false
    while (Date.now() < retryDeadline) {
      eligible = await device.page.evaluate(async ({ store, key }) => {
        const s = await window.stage5.state(store)
        const event = s.outbox.find(row => row.idempotencyKey === key)
        return event?.status === 'pending' && Date.parse(event.nextAttemptAt) <= Date.now()
      }, { store, key })
      if (eligible) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.equal(eligible, true, 'durable event must become eligible after actual backoff')
  }
  const openingKey = randomUUID()
  await a.page.evaluate(({ store, key }) => window.stage5.open(store, key), { store, key: openingKey })
  const [localOpening] = (await state(a)).movements
  let lostOpeningAck = false
  const openingRoute = '**/rest/v1/rpc/apply_cash_opening_sync_event'
  await a.page.route(openingRoute, async route => {
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    lostOpeningAck = true
    await route.abort('failed')
  }, { times: 1 })
  await assert.rejects(sync(a), /لم تكتمل مزامنة/)
  assert.equal(lostOpeningAck, true)
  await a.page.reload()
  await a.page.waitForFunction(() => Boolean(window.stage5))
  assert.equal((await state(a)).outbox[0].idempotencyKey, openingKey)
  await b.page.evaluate(id => window.stage5.hydrate(id), store)
  await waitForRetry(a, openingKey)
  await sync(a)
  await sync(b)
  await sync(a)
  assert.equal((await state(a)).movements[0].id, localOpening.id)
  for (const device of [a,b]) {
    const current = await state(device)
    assert.equal(current.outbox.length, 0)
    assert.equal(current.movements.length, 1)
    assert.equal(current.movements[0].amount, 1000)
    assert.equal(current.movements[0].referenceId, current.cash.id)
    assert.equal(current.movements[0].type, 'opening')
  }
  console.log('PASS opening on two devices after lost acknowledgement, reload and repeated sync')
  assert.equal((await state(b)).cash.balance, 1000)
  assert.notEqual((await state(a)).deviceId, (await state(b)).deviceId)

  await a.context.setOffline(true)
  assert.equal(await a.page.evaluate(() => navigator.onLine), false)
  const expense = await a.page.evaluate(({ store, key }) => window.stage5.expense(store, key, 175), { store, key: expenseKey })
  const local = await state(a)
  assert.equal(local.cash.balance, 825)
  assert.equal(local.expenses.length, 1)
  assert.equal(local.outbox.length, 1)
  assert.equal(local.outbox[0].idempotencyKey, expenseKey)
  assert.equal((await state(b)).cash.balance, 1000)
  const backup = await a.page.evaluate(() => window.stage5.backup())
  assert.equal(await a.page.evaluate(value => window.stage5.validateBackup(value), backup), true)
  assert.equal(await b.page.evaluate(value => window.stage5.validateBackup(value), backup), false)

  await a.context.setOffline(false)
  await a.page.reload()
  await a.page.waitForFunction(() => Boolean(window.stage5))
  assert.equal((await state(a)).outbox[0].idempotencyKey, expenseKey)
  assert.equal((await state(a)).expenses[0].id, expense.id)

  // Let the actual local database commit, but drop the HTTP response once.
  let committedWithoutAck = false
  const routePattern = '**/rest/v1/rpc/apply_expense_sync_event'
  await a.page.route(routePattern, async route => {
    const response = await route.fetch()
    if (!response.ok()) {
      await route.fulfill({ response })
      return
    }
    committedWithoutAck = true
    await route.abort('failed')
  }, { times: 1 })
  await assert.rejects(sync(a), /لم تكتمل مزامنة/)
  await a.page.unroute(routePattern)
  assert.equal(committedWithoutAck, true)
  const uncertain = await state(a)
  assert.equal(uncertain.outbox.length, 1)
  assert.equal(uncertain.outbox[0].idempotencyKey, expenseKey)
  assert.equal(uncertain.outbox[0].status, 'pending')

  await sync(b)
  assert.equal((await state(b)).cash.balance, 825)
  assert.equal((await state(b)).expenses.length, 1)
  await waitForRetry(a, expenseKey)
  await sync(a)
  await sync(b)
  const finalA = await state(a)
  const finalB = await state(b)
  for (const value of [finalA, finalB]) {
    assert.equal(value.outbox.length, 0)
    assert.equal(value.movements.filter(row => row.type === 'opening').length, 1)
    assert.equal(value.movements.reduce((sum,m)=>sum+(m.direction==='in'?m.amount:-m.amount),0),value.cash.balance)
    assert.equal(value.cash.balance, 825)
    assert.equal(value.expenses.length, 1)
    assert.equal(value.movements.filter(row => row.type === 'expense').length, 1)
  }
  assert.equal(finalA.cursor.revision, finalB.cursor.revision)
  const { count, error } = await admin.from('expenses').select('id', { count: 'exact', head: true }).eq('store_id', store)
  if (error) throw error
  assert.equal(count, 1, 'one committed remote financial record after retry')

  await b.page.evaluate(id => window.stage5.customer(id, 'Stage 5 reverse direction'), store)
  await sync(b)
  await sync(a)
  assert.equal((await state(a)).customers.length, 1)
  assert.equal((await state(b)).customers.length, 1)
  console.log('PASS Stage 5: isolated real Supabase, two distinct browser contexts, offline local expense, durable reload, lost server acknowledgement, same-key retry, one cloud expense, equal balance/cursors, reverse-direction customer sync, cross-device backup rejection.')

  // Force a genuinely paginated read from the isolated server, then interrupt
  // the next request. The real worker must have committed the first revision.
  const beforeDownload = (await state(a)).cursor.revision
  await b.page.evaluate(id => window.stage5.customer(id, 'Stage 5 download first'), store)
  await b.page.evaluate(id => window.stage5.customer(id, 'Stage 5 download second'), store)
  await sync(b)
  const downloadRoute = '**/rest/v1/rpc/read_store_changes'
  const requestedRevisions = []
  await a.page.route(downloadRoute, async route => {
    const args = route.request().postDataJSON()
    requestedRevisions.push(args.p_after_revision)
    if (requestedRevisions.length === 1) {
      const response = await route.fetch({ postData: { ...args, p_transaction_limit: 1 } })
      await route.fulfill({ response })
    } else {
      await route.abort('failed')
    }
  })
  await assert.rejects(sync(a))
  await a.page.unroute(downloadRoute)
  const interrupted = await state(a)
  assert.equal(interrupted.cursor.revision, beforeDownload + 1)
  assert.equal(interrupted.customers.length, 2)
  assert.deepEqual(requestedRevisions.slice(0, 2), [beforeDownload, beforeDownload + 1])
  await a.page.reload()
  await a.page.waitForFunction(() => Boolean(window.stage5))
  assert.equal((await state(a)).cursor.revision, beforeDownload + 1)
  await sync(a)
  assert.equal((await state(a)).customers.length, 3)
  assert.equal((await state(a)).cursor.revision, (await state(b)).cursor.revision)
  console.log('PASS Stage 5: real paginated download survives interrupted next page and browser reload; durable cursor resumes without duplicates.')

  const product = await a.page.evaluate(id => window.stage5.product(id), store)
  await sync(a)
  await sync(b)
  const price = async device => (await state(device)).products.find(row => row.id === product.id)?.retailPrice
  const edit = (device, value) => device.page.evaluate(({ store, id, value }) =>
    window.stage5.editProduct(store, id, value), { store, id: product.id, value })
  assert.equal(await price(b), 150)
  await a.context.setOffline(true)
  await edit(a, 170)
  await edit(b, 180)
  await sync(b)
  await a.context.setOffline(false)
  await sync(a)
  const conflict = (await state(a)).outbox.find(row => row.eventType === 'product.updated')
  assert.equal(conflict?.status, 'conflict')
  assert.equal(conflict?.failureCategory, 'business_conflict')
  assert.equal(await price(a), 170, 'local conflicting edit remains pinned')
  assert.equal(await price(b), 180)
  await a.page.evaluate(({ store, eventId }) => window.stage5.keepRemote(store, eventId), { store, eventId: conflict.id })
  await sync(a)
  assert.equal(await price(a), 180)
  assert.equal((await state(a)).outbox.length, 0)
  console.log('PASS Stage 5: actual two-device catalog conflict, local pinning, explicit keep-remote resolution.')

  await edit(a, 190)
  const lostEdit = (await state(a)).outbox.find(row => row.eventType === 'product.updated')
  assert.ok(lostEdit)
  const guardRoute = '**/rest/v1/rpc/apply_catalog_sync_event_with_conflict_guard'
  let catalogCommitted = false
  await a.page.route(guardRoute, async route => {
    const response = await route.fetch()
    if (!response.ok()) { await route.fulfill({ response }); return }
    catalogCommitted = true
    await route.abort('failed')
  }, { times: 1 })
  await assert.rejects(sync(a), /لم تكتمل مزامنة/)
  await a.page.unroute(guardRoute)
  assert.equal(catalogCommitted, true)
  await sync(b)
  assert.equal(await price(b), 190)
  await edit(b, 200)
  await sync(b)
  await waitForRetry(a, lostEdit.idempotencyKey)
  await sync(a)
  assert.equal((await state(a)).outbox.length, 0)
  assert.equal(await price(a), 200)
  assert.equal(await price(b), 200)
  const { data: currentProduct, error: productError } = await admin.from('products').select('retail_price').eq('id', product.id).eq('store_id', store).single()
  if (productError) throw productError
  assert.equal(currentProduct.retail_price, 200)
  console.log('PASS Stage 5: committed catalog receipt replay after another device edit does not overwrite the later price.')

  const purchaseKey = randomUUID()
  await a.context.setOffline(true)
  await a.page.evaluate(({ store, id, key }) => window.stage5.purchase(store, id, key),
    { store, id: product.id, key: purchaseKey })
  const afterLocalPurchase = await state(a)
  assert.equal(afterLocalPurchase.purchases.length, 1)
  assert.equal(afterLocalPurchase.cash.balance, 425)
  assert.equal(afterLocalPurchase.products[0].quantity, 4)
  assert.equal(afterLocalPurchase.products[0].stockValue, 400)
  assert.equal((await state(b)).products[0].quantity, 0)
  await a.context.setOffline(false)
  await sync(a)
  await sync(b)
  assert.equal((await state(b)).purchases.length, 1)
  assert.equal((await state(b)).cash.balance, 425)
  assert.equal((await state(b)).products[0].quantity, 4)

  const saleKey = randomUUID()
  await b.context.setOffline(true)
  await b.page.evaluate(({ store, id, key }) => window.stage5.sale(store, id, key),
    { store, id: product.id, key: saleKey })
  assert.equal((await state(b)).cash.balance, 825)
  assert.equal((await state(b)).products[0].quantity, 2)
  await b.context.setOffline(false)
  const saleRoute = '**/rest/v1/rpc/apply_sale_sync_event'
  let saleCommitted = false
  await b.page.route(saleRoute, async route => {
    const response = await route.fetch()
    if (!response.ok()) { await route.fulfill({ response }); return }
    saleCommitted = true
    await route.abort('failed')
  }, { times: 1 })
  await assert.rejects(sync(b), /لم تكتمل مزامنة/)
  await b.page.unroute(saleRoute)
  assert.equal(saleCommitted, true)
  await sync(a)
  assert.equal((await state(a)).sales.length, 1)
  assert.equal((await state(a)).products[0].quantity, 2)
  await waitForRetry(b, saleKey)
  await sync(b)
  await sync(a)
  const invoiceA = await state(a)
  const invoiceB = await state(b)
  for (const value of [invoiceA, invoiceB]) {
    assert.equal(value.movements.filter(row => row.type === 'opening').length, 1)
    assert.equal(value.movements.reduce((sum,m)=>sum+(m.direction==='in'?m.amount:-m.amount),0),value.cash.balance)
    assert.equal(value.cash.balance, 825)
    assert.equal(value.products[0].quantity, 2)
    assert.equal(value.products[0].stockValue, 200)
    assert.equal(value.sales.length, 1)
    assert.equal(value.purchases.length, 1)
    assert.equal(value.stockMovements.length, 2)
    assert.equal(value.movements.filter(row => row.type === 'purchase').length, 1)
    assert.equal(value.movements.filter(row => row.type === 'sale').length, 1)
    assert.equal(value.outbox.length, 0)
  }
  assert.equal(invoiceA.cursor.revision, invoiceB.cursor.revision)
  for (const table of ['sales', 'purchases']) {
    const { count, error } = await admin.from(table).select('id', { count: 'exact', head: true }).eq('store_id', store)
    if (error) throw error
    assert.equal(count, 1, 'one cloud invoice after retry: ' + table)
  }
  console.log('PASS Stage 5: actual offline purchase and reverse-direction sale, lost sale acknowledgement, one invoice each, equal stock, carrying value, cash and cursors.')

  const portable = await b.page.evaluate(() => window.stage5.portable())
  const c = await createDevice()
  await c.page.evaluate(value => window.stage5.importPortable(value), portable)
  const imported = await state(c)
  assert.equal(imported.store.syncStatus,'pending_link')
  assert.equal(imported.store.ownerUserId,undefined)
  assert.equal(imported.cursor,undefined)
  assert.equal(imported.outbox.length,0)
  assert.equal(imported.sales.length,1)
  const removed = await c.page.evaluate(({value,id})=>window.stage5.discardImported(value,id),{value:portable,id:store})
  assert.ok(removed>0)
  assert.equal((await state(c)).store,undefined)
  assert.equal((await state(c)).sales.length,0)
  await c.page.evaluate(id=>window.stage5.hydrate(id),store)
  const cloud = await state(c)
  assert.equal(cloud.store.syncStatus,'linked')
  assert.equal(cloud.cash.balance,825)
  assert.equal(cloud.sales.length,1)
  assert.equal(cloud.purchases.length,1)
  assert.equal(cloud.products[0].quantity,2)
  assert.equal(cloud.cursor.revision,invoiceA.cursor.revision)
  assert.equal(cloud.outbox.length,0)
  await assert.rejects(c.page.evaluate(({value,id})=>window.stage5.discardImported(value,id),{value:portable,id:store}),/ليس محل نقل/)
  for(const table of ['sales','purchases']){
    const {count,error}=await admin.from(table).select('id',{count:'exact',head:true}).eq('store_id',store)
    if(error)throw error
    assert.equal(count,1)
  }
  console.log('PASS Stage 5: explicit owner-authorized discard of exact portable copy, fresh cloud hydration, no historical replay or linked-store deletion.')
  // Only use the originating device for the operation. The peer must import
  // the server movement, while the origin must retain its original ID.
  const checkLedgers = async (origin, peer, type, balance, quantity, expected = 1) => {
    const before = await state(origin)
    const ids = rows => rows.filter(x => x.type === type).map(x => x.id).sort()
    assert.equal(ids(before.movements).length, expected, type)
    await sync(origin)
    await sync(peer)
    await sync(origin)
    const after = await state(origin)
    assert.deepEqual(ids(after.movements), ids(before.movements), type)
    assert.deepEqual(ids(after.stockMovements), ids(before.stockMovements), type)
    for (const s of [after, await state(peer)]) {
      assert.equal(s.outbox.length, 0, type)
      assert.equal(ids(s.movements).length, expected, type)
      assert.equal(s.cash.balance, balance, type)
      assert.equal(s.movements.reduce((total, m) => total + (m.direction === 'in' ? m.amount : -m.amount), 0), balance, type)
      assert.equal(s.products[0].quantity, quantity, type)
      assert.equal(s.stockMovements.reduce((total, m) => total + m.quantityChange, 0), quantity, type)
      assert.equal(s.products[0].stockValue, quantity * 100, type)
    }
  }
  await b.page.evaluate(async storeId => {
    const { createSaleReturn } = await import('/src/domain/operations.ts')
    const [sale] = (await window.stage5.state(storeId)).sales
    const [{ productId, lineId }] = sale.lines
    await createSaleReturn({ storeId, saleId: sale.id, refundMode: 'cash', idempotencyKey: crypto.randomUUID(),
      lines: [{ productId, saleLineId: lineId, quantity: 1 }] })
  }, store)
  await checkLedgers(b, a, 'sale_return', 625, 3)
  await a.page.evaluate(async storeId => {
    const { createPurchaseReturn } = await import('/src/domain/operations.ts')
    const [purchase] = (await window.stage5.state(storeId)).purchases
    const [{ productId, lineId }] = purchase.lines
    await createPurchaseReturn({ storeId, purchaseId: purchase.id, idempotencyKey: crypto.randomUUID(),
      lines: [{ productId, purchaseLineId: lineId, quantity: 2 }] })
  }, store)
  await checkLedgers(a, b, 'purchase_return', 825, 1)
  console.log('PASS two-device partial cash refunds and stock reversals.')

  const voidSale = await a.page.evaluate(async storeId => {
    const { createSale } = await import('/src/domain/operations.ts')
    const productId = (await window.stage5.state(storeId)).products[0].id
    return createSale({ storeId, cashPaid: 200, creditPaid: 0, idempotencyKey: crypto.randomUUID(),
      lines: [{ productId, unitPrice: 200, quantity: 1 }] })
  }, store)
  await sync(a)
  await sync(b)
  await a.page.evaluate(async sale => {
    const { cancelSale } = await import('/src/domain/operations.ts')
    await cancelSale(sale.storeId, sale.id, crypto.randomUUID(), 'اختبار إلغاء بيع')
  }, voidSale)
  await checkLedgers(a, b, 'sale_cancel', 825, 1)
  const voidPurchase = await a.page.evaluate(({ store, productId }) =>
    window.stage5.purchase(store, productId, crypto.randomUUID()), { store, productId: product.id })
  await sync(a)
  await sync(b)
  await a.page.evaluate(async purchase => {
    const { cancelPurchase } = await import('/src/domain/operations.ts')
    await cancelPurchase(purchase.storeId, purchase.id, crypto.randomUUID(), 'اختبار إلغاء شراء')
  }, voidPurchase)
  await checkLedgers(a, b, 'purchase_cancel', 825, 1)
  console.log('PASS two-device sale and purchase cancellations.')

  const parties = await a.page.evaluate(async storeId => {
    const { createSupplier, createCustomer } = await import('/src/domain/contacts.ts')
    const customer = await createCustomer({ storeId, name: 'عميل دفعتين' })
    const supplier = await createSupplier({ storeId, name: 'مورد دفعتين' })
    return { customer: customer.id, supplier: supplier.id }
  }, store)
  await sync(a)
  await a.page.evaluate(async ({ storeId, productId, parties }) => {
    const { createSale, createPurchase } = await import('/src/domain/operations.ts')
    await createSale({ storeId, customerId: parties.customer, cashPaid: 0, creditPaid: 200, idempotencyKey: crypto.randomUUID(),
      lines: [{ productId, unitPrice: 200, quantity: 1 }] })
    await createPurchase({ storeId, supplierId: parties.supplier, cashPaid: 0, creditPaid: 200, idempotencyKey: crypto.randomUUID(),
      lines: [{ productId, unitCost: 100, quantity: 2 }] })
  }, { storeId: store, productId: product.id, parties })
  await sync(a)
  await sync(b)
  for (const partyType of ['customer', 'supplier']) {
    for (const n of [1, 2]) {
      await a.page.evaluate(async args => {
        const { createPayment } = await import('/src/domain/operations.ts')
        await createPayment({ ...args, amount: 100, idempotencyKey: crypto.randomUUID() })
      }, { storeId: store, partyType, partyId: parties[partyType] })
      await checkLedgers(a, b, partyType + '_payment', partyType === 'customer' ? 825 + n * 100 : 1025 - n * 100, 2, n)
    }
  }
  for (const device of [a, b]) {
    const debtBalances = await device.page.evaluate(async id => {
      const { db } = await import('/src/data/db.ts')
      return (await db.debts.where('storeId').equals(id).toArray()).map(d => d.remainingAmount)
    }, store)
    assert.deepEqual(debtBalances, [0, 0])
  }
  console.log('PASS two distinct equal payments in each direction, both debts settled and cash reconciled.')

  // E13: real offline note, committed response lost, original key replay and
  // independent device hydration. Keep all prior ledger and close assertions.
  const debtKey=randomUUID()
  const debtNote='ملاحظة دين E13 <اختبار> & حفظ'
  const beforeDebt=new Map([[a,await state(a)],[b,await state(b)]])
  await a.context.setOffline(true)
  const noteDebt=await a.page.evaluate(async ({store,partyId,key,note})=>{
    const {createOpeningDebt}=await import('/src/domain/openingDebt.ts')
    const {adenDateKey}=await import('/src/domain/ledger.ts')
    return createOpeningDebt({storeId:store,partyType:'customer',partyId,amount:37,dateKey:adenDateKey(),note,idempotencyKey:key})
  },{store,partyId:parties.customer,key:debtKey,note:debtNote})
  assert.equal(noteDebt.note,debtNote)
  assert.equal((await state(a)).outbox.find(row=>row.idempotencyKey===debtKey)?.payload.debt.note,debtNote)
  await a.context.setOffline(false)
  await a.page.reload()
  await a.page.waitForFunction(()=>Boolean(window.stage5))
  const debtRoute='**/rest/v1/rpc/apply_opening_debt_note_sync_event'
  let noteCommitted=false
  await a.page.route(debtRoute,async route=>{
    const response=await route.fetch()
    if(!response.ok())return route.fulfill({response})
    noteCommitted=true
    await route.abort('failed')
  },{times:1})
  await assert.rejects(sync(a),/لم تكتمل مزامنة/)
  assert.equal(noteCommitted,true)
  await sync(b)
  await waitForRetry(a,debtKey)
  await sync(a)
  await sync(b)
  for(const device of [a,b]){
    const records=await device.page.evaluate(async ({store,partyId})=>{
      const {db}=await import('/src/data/db.ts')
      return {debts:await db.debts.where('storeId').equals(store).filter(d=>d.partyId===partyId).toArray(),party:await db.customers.get(partyId)}
    },{store,partyId:parties.customer})
    assert.equal(records.debts.filter(d=>d.note===debtNote).length,1)
    assert.equal(records.debts.find(d=>d.note===debtNote).remainingAmount,37)
    assert.equal(records.party.balance,37)
    assert.equal(records.debts.filter(d=>d.note==null).length,1)
    const after=await state(device)
    for(const field of ['cash','movements','sales','purchases','stockMovements'])assert.deepEqual(after[field],beforeDebt.get(device)[field],field)
    assert.equal(after.outbox.length,0)
  }
  const remoteNotes=await admin.from('debts').select('note,remaining_amount').eq('store_id',store).eq('note',debtNote)
  if(remoteNotes.error)throw remoteNotes.error
  assert.deepEqual(remoteNotes.data,[{note:debtNote,remaining_amount:37}])
  console.log('PASS E13: actual two-device note sync, offline save, lost acknowledgement, replay, old debt and unchanged cash/stock.')
  const close = await a.page.evaluate(async id => {
    const {closeDay} = await import('/src/domain/closing.ts')
    return closeDay(id,825)
  },store)
  assert.equal(close.difference,0)
  await sync(a)
  await sync(b)
  for (const device of [a,b]) {
    const closes = await device.page.evaluate(async id => {
      const {db} = await import('/src/data/db.ts')
      return db.dayCloses.where('storeId').equals(id).toArray()
    },store)
    assert.equal(closes.length,1)
    assert.equal(closes[0].expectedCash,825)
    assert.equal(closes[0].difference,0)
  }
  console.log('PASS two-device ledger reconciliation and closing after lost opening, expense and sale responses.')
} finally {
  for (const context of contexts) await context.close()
  await browser.close()
}

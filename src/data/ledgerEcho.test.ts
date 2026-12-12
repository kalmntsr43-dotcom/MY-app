import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { db } from './db'
import { completeFirstRun } from '../domain/setup'
import { closeDay } from '../domain/closing'
import { buildStoreReport } from '../domain/reports'
import { applyStoreChangeTransaction } from './applyStoreChanges'
import { saveSyncEntityMapping } from './syncEntityMap'
import type { StoreChangeTransaction } from './storeChanges'

const storeId = 'local-store'
const day = '2026-12-12'
const at = day + 'T07:00:00Z'
const base = { storeId, createdAt: at, updatedAt: at }
const key = 'test-first-run'
function echo(id: string, data: Record<string, unknown>, revision = 1): StoreChangeTransaction {
  return { revision, transactionId: revision + 9, committedAt: at, changes: [{
    sequenceNo: 1, entityType: 'cashMovement', entityId: id, operation: 'upsert',
    rowData: { id, store_id: storeId, date_key: day, created_at: at, description: 'افتتاح',
      movement_type: 'opening', amount: 1234, direction: 'in', reference_id: 'remote-account',
      idempotency_key: 'setup:' + key + ':cash-opening', ...data },
  }] }
}
beforeEach(async () => {
  await db.delete()
  await db.open()
  await db.syncCursors.add({ storeId, revision: 0, updatedAt: at })
})
async function setup(openingCash = 1234) {
  const input = { storeName: 'اختبار', storeId, activity: 'grocery' as const, openingCash,
    ownerUserId: 'owner', dateKey: day, idempotencyKey: key, inventory: [], customerDebts: [], supplierDebts: [] }
  await completeFirstRun(input)
  await completeFirstRun(input)
  const accounts = await db.cashAccounts.toArray()
  expect(accounts).toHaveLength(1)
  const [event] = await db.syncOutbox.toArray()
  expect(event.idempotencyKey).toBe('setup:' + key + ':cash-opening')
  // The existing RPC acknowledges only the account. Model the committed acknowledgement.
  await saveSyncEntityMapping({ storeId, entityType: 'cashAccount', localId: accounts[0].id, remoteId: 'remote-account' })
  await db.syncOutbox.delete(event.id)
  return accounts[0].id
}

it.each([1234, 0])('preserves exactly one opening through pull, replay and close (%i)', async amount => {
  const accountId = await setup(amount)
  const original = await db.cashMovements.toArray()
  const change = echo('cloud-opening', { amount })
  expect(await applyStoreChangeTransaction(storeId, change)).toBe('applied')
  expect(await applyStoreChangeTransaction(storeId, change)).toBe('already_applied')
  const rows = await db.cashMovements.toArray()
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ id: original[0]?.id ?? 'cloud-opening', referenceId: accountId, amount })
  expect(await db.syncEntityMappings.where('remoteId').equals('cloud-opening').first()).toMatchObject({ localId: rows[0].id })
  const report = await buildStoreReport(storeId, 'today', new Date(at))
  expect(report).toMatchObject({ sales: 0, cashIn: 0, cashOut: 0, cashLedgerDifference: 0, cashBalance: amount })
  expect(await closeDay(storeId, amount, undefined, day)).toMatchObject({ difference: 0, expectedCash: amount })
})

it.each([
  { amount: 1233 }, { direction: 'out' }, { date_key: '2026-12-13' }, { reference_id: 'wrong' },
  { idempotency_key: 'other-request' }, { idempotency_key: null }, { store_id: 'other-store' },
])('rolls back the entire page on conflicting opening evidence %j', async data => {
  const id = await setup()
  const transaction = echo('server-movement', data)
  transaction.changes.unshift({ sequenceNo: 0, entityType: 'cashAccount', operation: 'upsert', entityId: 'remote-account',
    rowData: { id: 'remote-account', store_id: storeId, created_at: at, balance: 1233 } })
  await expect(applyStoreChangeTransaction(storeId, transaction)).rejects.toThrow()
  expect((await db.cashAccounts.get(id))?.balance).toBe(1234)
  expect(await db.cashMovements.count()).toBe(1)
  expect(await db.syncEntityMappings.count()).toBe(1)
  expect((await db.syncCursors.get(storeId))?.revision).toBe(0)
})

it('leaves existing ambiguous movements untouched for review', async () => {
  await setup()
  const original = await db.cashMovements.toArray()
  await db.cashMovements.add({ ...original[0], id: 'legacy-duplicate' })
  const before = await db.cashMovements.toArray()
  await expect(applyStoreChangeTransaction(storeId, echo('remote', {}))).rejects.toThrow(/مطابقة/)
  expect(await db.cashMovements.toArray()).toEqual(before)
  expect((await db.syncCursors.get(storeId))?.revision).toBe(0)
})

it('imports a movement from another device without borrowing a different store’s identity', async () => {
  await db.cashMovements.add({ ...base, storeId: 'other', id: 'foreign', referenceId: 'remote-account',
    dateKey: day, type: 'opening', amount: 1234, direction: 'in', description: '' })
  await applyStoreChangeTransaction(storeId, echo('remote', {}))
  expect((await db.cashMovements.get('remote'))?.storeId).toBe(storeId)
  expect((await db.cashMovements.get('foreign'))?.storeId).toBe('other')
})

it.each([
  ['customer_payment', 'payment', 'in'], ['supplier_payment', 'payment', 'out'],
  ['sale_return', 'saleReturn', 'out'], ['purchase_return', 'purchaseReturn', 'in'],
  ['sale_cancel', 'sale', 'out'], ['purchase_cancel', 'purchase', 'in'],
] as const)('keeps two equal %s amounts independent across acknowledgements', async (type, entityType, direction) => {
  for (const n of [1, 2]) {
    const referenceId = 'local-' + n
    const idempotencyKey = 'payment-' + n
    await db.operations.add({ ...base, id: 'op-' + n, operation: type, idempotencyKey, dateKey: day, referenceId })
    await db.cashMovements.add({ ...base, id: 'movement-' + n, type, amount: 100, direction, dateKey: day, referenceId, description: '' })
    await saveSyncEntityMapping({ storeId, entityType, localId: referenceId, remoteId: 'ref-' + n })
    const transaction = echo('remote-' + n, {
      amount: 100, direction, movement_type: type, reference_id: 'ref-' + n, idempotency_key: idempotencyKey,
    }, n)
    await applyStoreChangeTransaction(storeId, transaction)
    expect(await db.syncEntityMappings.where('remoteId').equals('remote-' + n).first()).toMatchObject({ localId: 'movement-' + n })
  }
  expect(await db.cashMovements.count()).toBe(2)
})

it.each(['sale_return','purchase_return','sale_cancel','purchase_cancel'] as const)(
  'links %s stock by source line even for identical products in reverse feed order', async type => {
    const referenceId = 'document'
    await db.operations.add({ ...base, id: 'op', operation: type, dateKey: day, referenceId, idempotencyKey: 'stock:key' })
    const quantity = type.startsWith('sale') ? 1 : -1
    const t = echo('unused', {})
    t.changes = []
    for (const n of [2, 1]) {
      await db.stockMovements.add({ ...base, id: 'stock-' + n, type, sourceLineId: 'line-' + n, referenceId, dateKey: day,
        quantityChange: quantity, costImpact: 50 * quantity, productId: 'item' })
      t.changes.push({ sequenceNo: t.changes.length + 1, entityId: 'server-' + n, entityType: 'stockMovement', operation: 'upsert',
        rowData: { id: 'server-' + n, store_id: storeId, date_key: day, movement_type: type, created_at: at,
          quantity_change: quantity, cost_impact: 50 * quantity, product_id: 'item', reference_id: referenceId,
          idempotency_key: 'stock:key:line-' + n } })
    }
    await applyStoreChangeTransaction(storeId, t)
    expect(await db.stockMovements.count()).toBe(2)
    for (const n of [1,2]) {
      expect(await db.syncEntityMappings.where('remoteId').equals('server-' + n).first()).toMatchObject({ localId: 'stock-' + n })
      expect((await db.stockMovements.get('stock-' + n))?.sourceLineId).toBe('line-' + n)
    }
  })

it('rejects two different server IDs for the same local entry in a single revision', async () => {
  await setup()
  const change = echo('remote-a', {})
  change.changes.push({ ...echo('remote-b', {}).changes[0], sequenceNo: 2 })
  await expect(applyStoreChangeTransaction(storeId, change)).rejects.toThrow()
  expect(await db.cashMovements.count()).toBe(1)
  expect(await db.syncEntityMappings.count()).toBe(1)
  expect((await db.syncCursors.get(storeId))?.revision).toBe(0)
})

it('requires the confirmed account even when there is no local zero entry', async () => {
  await setup(0)
  const change = echo('remote', { amount: 0, reference_id: 'unrelated' })
  await expect(applyStoreChangeTransaction(storeId, change)).rejects.toThrow()
  expect(await db.cashMovements.count()).toBe(0)
  expect((await db.syncCursors.get(storeId))?.revision).toBe(0)
})

it('does not import the same client payment key with an unrelated parent', async () => {
  await db.operations.add({ ...base, id: 'op', operation: 'customer_payment', idempotencyKey: 'same', dateKey: day, referenceId: 'local' })
  const change = echo('remote', { reference_id: 'unrelated', idempotency_key: 'same', movement_type: 'customer_payment' })
  await expect(applyStoreChangeTransaction(storeId, change)).rejects.toThrow()
  expect(await db.cashMovements.count()).toBe(0)
  expect((await db.syncCursors.get(storeId))?.revision).toBe(0)
})

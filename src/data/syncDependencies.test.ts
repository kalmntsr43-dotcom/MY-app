import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { saveSyncEntityMapping } from './syncEntityMap'
import { getMissingSyncDependencies, getSyncEventDependencies } from './syncDependencies'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('اعتماديات أحداث المزامنة', () => {
  it('يستخرج اعتماديات البيع ويمنع إرساله قبل ربط المنتج والعميل', async () => {
    const event = {
      eventType: 'sale.created' as const,
      payload: {
        schemaVersion: 1,
        sale: {
          id: 'sale-local',
          customerId: 'customer-local',
          lines: [{ productId: 'product-local', lotAllocations: [{ purchaseId: 'purchase-local', purchaseLineId: 'purchase-line-local' }] }, { productId: 'product-local' }],
        },
        cashMovements: [{ amount: 250 }],
        cashAccount: { id: 'cash-local' },
      },
    }
    expect(getSyncEventDependencies(event)).toEqual([
      { entityType: 'product', localId: 'product-local' },
      { entityType: 'purchase', localId: 'purchase-local' },
      { entityType: 'purchaseLine', localId: 'purchase-line-local' },
      { entityType: 'customer', localId: 'customer-local' },
      { entityType: 'cashAccount', localId: 'cash-local' },
    ])
    expect(await getMissingSyncDependencies('store-1', event)).toHaveLength(5)
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'product', localId: 'product-local', remoteId: 'product-remote' })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([
      { entityType: 'purchase', localId: 'purchase-local' },
      { entityType: 'purchaseLine', localId: 'purchase-line-local' },
      { entityType: 'customer', localId: 'customer-local' },
      { entityType: 'cashAccount', localId: 'cash-local' },
    ])
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'purchase', localId: 'purchase-local', remoteId: 'purchase-remote' })
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'purchaseLine', localId: 'purchase-line-local', remoteId: 'purchase-line-remote' })
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'customer', localId: 'customer-local', remoteId: 'customer-remote' })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([
      { entityType: 'cashAccount', localId: 'cash-local' },
    ])
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'cashAccount', localId: 'cash-local', remoteId: 'cash-remote' })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([])
  })

  it('يربط التسديد بالديون والطرف ومرتجع البيع بالفاتورة والمنتجات', () => {
    const payment = {
      eventType: 'payment.created' as const,
      payload: {
        schemaVersion: 1,
        payment: { partyType: 'customer', partyId: 'customer-1' },
        allocations: [{ debtId: 'debt-1' }, { debtId: 'debt-2' }],
      },
    }
    expect(getSyncEventDependencies(payment)).toEqual([
      { entityType: 'customer', localId: 'customer-1' },
      { entityType: 'debt', localId: 'debt-1' },
      { entityType: 'debt', localId: 'debt-2' },
    ])
    const returned = {
      eventType: 'sale_return.created' as const,
      payload: {
        schemaVersion: 1,
        sale: { id: 'sale-1' },
        saleReturn: { refundMode: 'credit', lines: [{ productId: 'product-1', saleLineId: 'sale-line-1' }] },
        debts: [{ id: 'sale-debt-1' }],
      },
    }
    expect(getSyncEventDependencies(returned)).toEqual([
      { entityType: 'sale', localId: 'sale-1' },
      { entityType: 'product', localId: 'product-1' },
      { entityType: 'saleLine', localId: 'sale-line-1' },
      { entityType: 'debt', localId: 'sale-debt-1' },
    ])
  })

  it('يربط التلف والجرد بمتغير المنتج ودفعة الشراء وسطرها قبل الإرسال', () => {
    const damage = {
      eventType: 'inventory.damage_created' as const,
      payload: {
        schemaVersion: 1,
        damage: {
          productId: 'product-1',
          variantId: 'variant-1',
          lotAllocations: [
            { purchaseId: 'purchase-1', purchaseLineId: 'purchase-line-1', quantity: 2 },
            { purchaseId: 'purchase-1', purchaseLineId: 'purchase-line-2', quantity: 1 },
          ],
        },
      },
    }
    expect(getSyncEventDependencies(damage)).toEqual([
      { entityType: 'product', localId: 'product-1' },
      { entityType: 'productVariant', localId: 'variant-1' },
      { entityType: 'purchase', localId: 'purchase-1' },
      { entityType: 'purchaseLine', localId: 'purchase-line-1' },
      { entityType: 'purchaseLine', localId: 'purchase-line-2' },
    ])
    const count = {
      eventType: 'inventory.stock_count_created' as const,
      payload: {
        schemaVersion: 1,
        count: {
          productId: 'product-2',
          lotAllocations: [{ purchaseId: 'purchase-2', purchaseLineId: 'purchase-line-3', quantity: 4 }],
        },
      },
    }
    expect(getSyncEventDependencies(count)).toEqual([
      { entityType: 'product', localId: 'product-2' },
      { entityType: 'purchase', localId: 'purchase-2' },
      { entityType: 'purchaseLine', localId: 'purchase-line-3' },
    ])
  })

  it('يرفض المرتجعات الآجلة إذا غابت بيانات الدين المرتبط', () => {
    expect(() => getSyncEventDependencies({
      eventType: 'sale_return.created',
      payload: { schemaVersion: 1, sale: { id: 'sale-1' }, saleReturn: { refundMode: 'credit', lines: [] } },
    })).toThrow('تفتقد الدين المرتبط')
    expect(() => getSyncEventDependencies({
      eventType: 'purchase_return.created',
      payload: { schemaVersion: 1, purchase: { id: 'purchase-1' }, purchaseReturn: { lines: [] } },
    })).toThrow('تفتقد ديون المورد')
  })

  it('يرفض الحمولات الناقصة بدلاً من تجاوز الاعتماديات بصمت', () => {
    expect(() => getSyncEventDependencies({
      eventType: 'sale.created',
      payload: { schemaVersion: 1, sale: { id: 'sale-1', lines: [] } },
    })).not.toThrow()
    expect(() => getSyncEventDependencies({
      eventType: 'payment.created',
      payload: { schemaVersion: 1, payment: { partyType: 'customer', partyId: 'customer-1' } },
    })).toThrow('توزيع الديون')
  })
})

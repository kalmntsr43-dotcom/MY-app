import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { enqueueSyncEvent } from './syncOutbox'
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
          lines: [{ productId: 'product-local' }, { productId: 'product-local' }],
        },
        cashMovements: [{ amount: 250 }],
        cashAccount: { id: 'cash-local' },
      },
    }
    expect(getSyncEventDependencies(event)).toEqual([
      { entityType: 'product', localId: 'product-local' },
      { entityType: 'customer', localId: 'customer-local' },
      { entityType: 'cashAccount', localId: 'cash-local' },
    ])
    expect(await getMissingSyncDependencies('store-1', event)).toHaveLength(3)
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'product', localId: 'product-local', remoteId: 'product-remote' })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([
      { entityType: 'customer', localId: 'customer-local' },
      { entityType: 'cashAccount', localId: 'cash-local' },
    ])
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


  it('ينتظر ربط المنتج الأب قبل إنشاء متغير المنتج', async () => {
    const event = {
      eventType: 'productVariant.created' as const,
      payload: {
        schemaVersion: 1,
        variant: { id: 'variant-local', productId: 'product-parent' },
        product: { id: 'product-parent' },
      },
    }

    expect(getSyncEventDependencies(event)).toEqual([
      { entityType: 'product', localId: 'product-parent' },
    ])
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([
      { entityType: 'product', localId: 'product-parent' },
    ])

    await saveSyncEntityMapping({
      storeId: 'store-1',
      entityType: 'product',
      localId: 'product-parent',
      remoteId: 'product-remote',
    })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([])
  })

  it('waits for both the parent product and existing variant mapping before update or archive', async () => {
    const event = {
      eventType: 'productVariant.updated' as const,
      payload: {
        schemaVersion: 1,
        variant: { id: 'variant-local', productId: 'product-parent' },
        baseVariant: { id: 'variant-local', productId: 'product-parent' },
      },
    }
    expect(getSyncEventDependencies(event)).toEqual([
      { entityType: 'product', localId: 'product-parent' },
      { entityType: 'productVariant', localId: 'variant-local' },
    ])
    expect(await getMissingSyncDependencies('store-1', event)).toHaveLength(2)
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'product', localId: 'product-parent', remoteId: 'product-remote' })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([
      { entityType: 'productVariant', localId: 'variant-local' },
    ])
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'productVariant', localId: 'variant-local', remoteId: 'variant-remote' })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([])
  })

  it.each([
    {
      name: 'البيع',
      event: {
        eventType: 'sale.created' as const,
        payload: { schemaVersion: 1, sale: { lines: [{ productId: 'product-1', variantId: 'variant-1' }] } },
      },
    },
    {
      name: 'الشراء',
      event: {
        eventType: 'purchase.created' as const,
        payload: { schemaVersion: 1, purchase: { lines: [{ productId: 'product-1', variantId: 'variant-1' }] } },
      },
    },
    {
      name: 'مرتجع البيع',
      event: {
        eventType: 'sale_return.created' as const,
        payload: {
          schemaVersion: 1,
          sale: { id: 'sale-1' },
          saleReturn: { refundMode: 'cash', lines: [{ productId: 'product-1', variantId: 'variant-1', saleLineId: 'sale-line-1' }] },
        },
      },
    },
    {
      name: 'مرتجع الشراء',
      event: {
        eventType: 'purchase_return.created' as const,
        payload: {
          schemaVersion: 1,
          purchase: { id: 'purchase-1' },
          purchaseReturn: { lines: [{ productId: 'product-1', variantId: 'variant-1', purchaseLineId: 'purchase-line-1' }] },
          debts: [],
        },
      },
    },
  ])('يضيف تبعية ربط المتغير إلى حدث $name', async ({ event }) => {
    expect(getSyncEventDependencies(event)).toContainEqual({
      entityType: 'productVariant',
      localId: 'variant-1',
    })
    expect(await getMissingSyncDependencies('store-1', event)).toContainEqual({
      entityType: 'productVariant',
      localId: 'variant-1',
    })

    await saveSyncEntityMapping({
      storeId: 'store-1',
      entityType: 'productVariant',
      localId: 'variant-1',
      remoteId: 'variant-remote',
    })
    expect(await getMissingSyncDependencies('store-1', event)).not.toContainEqual({
      entityType: 'productVariant',
      localId: 'variant-1',
    })
  })
  it('ينتظر تأكيد مزامنة المرتجع الأصلي قبل رفع إعادة تفعيل المتغير', async () => {
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'product', localId: 'product-parent', remoteId: 'product-remote' })
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'productVariant', localId: 'variant-local', remoteId: 'variant-remote' })
    const event = {
      eventType: 'productVariant.updated' as const,
      payload: {
        schemaVersion: 1,
        variant: { id: 'variant-local', productId: 'product-parent', archived: false },
        baseVariant: { id: 'variant-local', productId: 'product-parent', archived: true },
        reactivationSourceEventKey: 'sale-return-source-key',
      },
    }
    const timestamp = new Date().toISOString()
    await db.syncOutbox.bulkPut([
      {
        id: 'source-return-event', storeId: 'store-1', eventType: 'sale_return.created',
        idempotencyKey: 'sale-return-source-key', payload: { schemaVersion: 1 },
        status: 'pending', attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp, updatedAt: timestamp,
      },
      {
        id: 'archive-variant-event', storeId: 'store-1', eventType: 'productVariant.archived',
        idempotencyKey: 'variant-archive-source-key',
        payload: { schemaVersion: 1, variant: { id: 'variant-local' } },
        status: 'pending', attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp, updatedAt: timestamp,
      },
    ])
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([
      { entityType: 'operation', localId: 'source:sale-return-source-key' },
      { entityType: 'operation', localId: 'productVariant.archived:variant-local' },
    ])
    await db.syncOutbox.delete('source-return-event')
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([
      { entityType: 'operation', localId: 'productVariant.archived:variant-local' },
    ])
    await db.syncOutbox.delete('archive-variant-event')
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([])
  })

  it('orders stock depletion, archive, return, reactivation and later stock operations without a future-archive cycle', async () => {
    const storeId = 'store-1'
    const productId = 'product-parent'
    const variantId = 'variant-local'
    const saleId = 'sale-local'
    const saleLineId = 'sale-line-local'
    for (const [entityType, id] of [['product', productId], ['productVariant', variantId], ['sale', saleId], ['saleLine', saleLineId]] as const) {
      await saveSyncEntityMapping({ storeId, entityType, localId: id, remoteId: 'remote-' + id })
    }
    const variant = { id: variantId, productId, archived: true }
    const sale = { id: saleId, lines: [{ productId, variantId }] }
    const line = { productId, variantId, saleLineId }
    const now = new Date('2026-12-08T10:00:00.000Z')
    const depletion = await enqueueSyncEvent({ storeId, eventType: 'sale.created', idempotencyKey: 'stock-depletion', payload: { schemaVersion: 1, sale }, now })
    const archive = await enqueueSyncEvent({ storeId, eventType: 'productVariant.archived', idempotencyKey: 'first-archive', payload: { variant, baseVariant: { ...variant, archived: false } }, now })
    const reversal = await enqueueSyncEvent({ storeId, eventType: 'sale_return.created', idempotencyKey: 'restore-stock', payload: { schemaVersion: 1, sale, saleReturn: { lines: [line], refundMode: 'cash' } }, now })
    const reactivate = await enqueueSyncEvent({ storeId, eventType: 'productVariant.updated', idempotencyKey: 'reactivate-stock', payload: { schemaVersion: 1, variant: { ...variant, archived: false }, baseVariant: variant, reactivationSourceEventKey: reversal.idempotencyKey }, now })
    const nextSale = await enqueueSyncEvent({ storeId, eventType: 'sale.created', idempotencyKey: 'next-stock-sale', payload: { schemaVersion: 1, sale }, now })
    const futureArchive = await enqueueSyncEvent({ storeId, eventType: 'productVariant.archived', idempotencyKey: 'future-archive', payload: { schemaVersion: 1, variant, baseVariant: { ...variant, archived: false } }, now })
    expect(await getMissingSyncDependencies(storeId, archive)).toContainEqual({ entityType: 'operation', localId: 'source:stock-depletion' })
    expect(await getMissingSyncDependencies(storeId, reversal)).toContainEqual({ entityType: 'operation', localId: 'source:first-archive' })
    expect(await getMissingSyncDependencies(storeId, reactivate)).toContainEqual({ entityType: 'operation', localId: 'source:restore-stock' })
    expect(await getMissingSyncDependencies(storeId, nextSale)).toContainEqual({ entityType: 'operation', localId: 'source:reactivate-stock' })
    expect(await getMissingSyncDependencies(storeId, futureArchive)).toContainEqual({ entityType: 'operation', localId: 'source:next-stock-sale' })
    await db.syncOutbox.update(archive.id, { status: 'conflict' })
    expect(await getMissingSyncDependencies(storeId, reversal)).toContainEqual({ entityType: 'operation', localId: 'source:first-archive' })
    for (const event of [depletion, archive, reversal, reactivate, nextSale, futureArchive]) {
      expect(await getMissingSyncDependencies(storeId, event)).toEqual([])
      await db.syncOutbox.delete(event.id)
    }
  })

  it.each([
    { eventType: 'inventory.damage_created' as const, field: 'damage' },
    { eventType: 'inventory.stock_count_created' as const, field: 'count' },
  ])('waits for variant mapping before $eventType', async ({ eventType, field }) => {
    const event = { eventType, payload: { schemaVersion: 1, [field]: { productId: 'p', variantId: 'v' } } }
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'product', localId: 'p', remoteId: 'remote-p' })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([{ entityType: 'productVariant', localId: 'v' }])
    await saveSyncEntityMapping({ storeId: 'store-2', entityType: 'productVariant', localId: 'v', remoteId: 'other-v' })
    expect(await getMissingSyncDependencies('store-1', event)).toHaveLength(1)
    await saveSyncEntityMapping({ storeId: 'store-1', entityType: 'productVariant', localId: 'v', remoteId: 'remote-v' })
    expect(await getMissingSyncDependencies('store-1', event)).toEqual([])
  })

})

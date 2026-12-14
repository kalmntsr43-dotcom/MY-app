import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import {
  createSameDeviceRecoveryBackup,
  restoreSameDeviceRecoveryBackup,
  validateSameDeviceRecoveryBackup,
  validateSameDeviceRecoveryTables,
} from './sameDeviceRecoveryBackup'

const deviceId = 'stable-device-identity-A'
const timestamp = '2026-12-10T10:00:00.000Z'

async function seedStore() {
  await db.stores.put({
    id: 'store-1', storeId: 'store-1', createdAt: timestamp, updatedAt: timestamp,
    name: 'محل الاستعادة', activity: 'grocery', role: 'owner', preventNegativeStock: true,
  })
}

beforeEach(async () => {
  await db.delete()
  await db.open()

})

describe('استعادة النسخة على الجهاز نفسه', () => {
  it('يرفض متغير صنف لا يرتبط بمنتج موجود قبل إنشاء النسخة', async () => {
    await seedStore()
    await db.productVariants.put({
      id: 'orphan-variant', storeId: 'store-1', productId: 'missing-product',
      createdAt: timestamp, updatedAt: timestamp, attributes: {}, quantity: 1,
      stockValue: 100, unitCost: 100, retailPrice: 150, wholesalePrice: 130,
      reorderLevel: 0, archived: false,
    })
    await expect(createSameDeviceRecoveryBackup(deviceId)).rejects.toThrow('متغير صنف مرتبط بمنتج غير موجود')
  })

  it('preserves the genuine reserved onboarding marker in a same-device archive', async () => {
    await seedStore()
    await db.operations.put({id:'setup-marker',storeId:'setup',operation:'opening',
      referenceId:'store-1',idempotencyKey:'setup-key',dateKey:'2026-12-10',
      createdAt:timestamp,updatedAt:timestamp})
    const backup=await createSameDeviceRecoveryBackup(deviceId)
    expect(backup.tables.operations).toHaveLength(1)
    await db.operations.clear()
    await restoreSameDeviceRecoveryBackup(backup,deviceId)
    expect(await db.operations.get('setup-marker')).toMatchObject({referenceId:'store-1',idempotencyKey:'setup-key'})
  })

  it('rejects a reserved onboarding marker referring to an absent store', async () => {
    await seedStore()
    await db.operations.put({id:'bad-setup',storeId:'setup',operation:'opening',
      referenceId:'not-in-archive',idempotencyKey:'setup-key',dateKey:'2026-12-10',
      createdAt:timestamp,updatedAt:timestamp})
    await expect(createSameDeviceRecoveryBackup(deviceId)).rejects.toThrow('محل غير موجود')
  })

  it('accepts a cloud stock movement with no optional variant', async () => {
    await seedStore()
    await db.stockMovements.put({id:'stock-1',storeId:'store-1',productId:'product-1',
      variantId:null as unknown as undefined,type:'purchase',quantityChange:1,costImpact:100,
      carryingValueImpact:100,referenceId:'purchase-1',dateKey:'2026-12-10',createdAt:timestamp,updatedAt:timestamp})
    const backup=await createSameDeviceRecoveryBackup(deviceId)
    expect((await validateSameDeviceRecoveryBackup(backup,deviceId)).valid).toBe(true)
  })

  it.each([
    ['sales', 'customerId', 'customers'],
    ['purchases', 'supplierId', 'suppliers'],
    ['saleReturns', 'saleId', 'sales'],
    ['purchaseReturns', 'purchaseId', 'purchases'],
    ['paymentAllocations', 'paymentId', 'payments'],
    ['paymentAllocations', 'debtId', 'debts'],
    ['stockMovements', 'productId', 'products'],
  ])('SYNC07 rejects cross-store %s reference %s without altering existing records', async (table, field, target) => {
    await seedStore()
    await db.stores.put({
      id: 'store-2', storeId: 'store-2', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل ثان', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const targetRow = { id: 'foreign-target', storeId: 'store-2', lines: [] }
    const sourceRow = { id: 'local-source', storeId: 'store-1', [field]: 'foreign-target', lines: [] }
    const corrupt = {
      ...backup,
      tables: { ...backup.tables, [target]: [targetRow], [table]: [sourceRow] },
    }
    const result = await validateSameDeviceRecoveryBackup(corrupt, deviceId)
    expect(result.valid).toBe(false)
    expect(result.message).toContain('مرجع تابع لمحل آخر')
    await expect(restoreSameDeviceRecoveryBackup(corrupt, deviceId)).rejects.toThrow('مرجع تابع لمحل آخر')
    expect(await db.stores.count()).toBe(2)
    expect(await db.table(table).count()).toBe(0)
  })

  it('SYNC07 distinguishes a foreign invoice product from an absent historical reference', async () => {
    await seedStore()
    await db.stores.put({
      id: 'store-2', storeId: 'store-2', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل ثان', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const sale = { id: 'historical-sale', storeId: 'store-1', lines: [{ productId: 'historical-product' }] }
    const legacyTables = { ...backup.tables, sales: [sale] }
    expect(validateSameDeviceRecoveryTables(legacyTables)).toBeNull()
    const foreignTables = { ...legacyTables, products: [{ id: 'historical-product', storeId: 'store-2' }] }
    expect(validateSameDeviceRecoveryTables(foreignTables)).toContain('مرجع تابع لمحل آخر')
    const ownTables = { ...legacyTables, products: [{ id: 'historical-product', storeId: 'store-1' }] }
    expect(validateSameDeviceRecoveryTables(ownTables)).toBeNull()
    expect(sale.lines[0].productId).toBe('historical-product')
  })

  it('SYNC07 refuses duplicate pending operation keys for the same store without removing either record', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const event = {
      id: 'duplicate-event-a', storeId: 'store-1', eventType: 'customer.created' as const,
      idempotencyKey: 'same-store-key', payload: { customer: { id: 'customer-a' } },
      status: 'pending' as const, attempts: 0, nextAttemptAt: timestamp,
      createdAt: timestamp, updatedAt: timestamp,
    }
    const second = { ...event, id: 'duplicate-event-b', payload: { customer: { id: 'customer-b' } } }
    const ambiguous = { ...backup, tables: { ...backup.tables, syncOutbox: [event, second] } }
    expect((await validateSameDeviceRecoveryBackup(ambiguous, deviceId)).message).toContain('مفتاح مزامنة مكرر')
    await expect(restoreSameDeviceRecoveryBackup(ambiguous, deviceId)).rejects.toThrow('مفتاح مزامنة مكرر')
    expect(await db.syncOutbox.count()).toBe(0)
    await db.syncOutbox.bulkAdd([event, second])
    await expect(createSameDeviceRecoveryBackup(deviceId)).rejects.toThrow('مفتاح مزامنة مكرر')
    expect(await db.syncOutbox.get(event.id)).toEqual(event)
    expect(await db.syncOutbox.get(second.id)).toEqual(second)
  })

  it('SYNC07 permits the same pending operation key in two independent stores', async () => {
    await seedStore()
    await db.stores.put({
      id: 'store-2', storeId: 'store-2', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل مستقل', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const event = {
      id: 'event-a', storeId: 'store-1', eventType: 'customer.created' as const,
      idempotencyKey: 'independent-store-key', payload: { customer: { id: 'customer-a' } },
      status: 'pending' as const, attempts: 0, nextAttemptAt: timestamp,
      createdAt: timestamp, updatedAt: timestamp,
    }
    const second = { ...event, id: 'event-b', storeId: 'store-2' }
    await db.syncOutbox.bulkAdd([event, second])
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    expect((await validateSameDeviceRecoveryBackup(backup, deviceId)).valid).toBe(true)
    await db.syncOutbox.clear()
    await restoreSameDeviceRecoveryBackup(backup, deviceId)
    expect(await db.syncOutbox.get(event.id)).toEqual(event)
    expect(await db.syncOutbox.get(second.id)).toEqual(second)
  })

  it('ينشئ نسخة تشمل الجداول الثلاثين وبصمة سلامة', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    expect(Object.keys(backup.tables)).toHaveLength(30)
    expect(backup.checksum).toMatch(/^[a-f0-9]{64}$/)
    expect((await validateSameDeviceRecoveryBackup(backup, deviceId)).valid).toBe(true)
  })

  it('rejects rollback of a newer acknowledged cursor even with an empty outbox', async () => {
    await seedStore()
    await db.syncCursors.put({storeId:'store-1',revision:7,updatedAt:timestamp})
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await db.syncCursors.put({storeId:'store-1',revision:8,updatedAt:timestamp})
    await expect(restoreSameDeviceRecoveryBackup(backup,deviceId)).rejects.toThrow('مؤشر المزامنة الحالي أحدث')
    expect(await db.syncCursors.get('store-1')).toMatchObject({revision:8})
    expect(await db.syncOutbox.count()).toBe(0)
  })

  it('preserves acknowledged and legacy business rows absent from an old archive', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await db.customers.add({id:'new-customer',storeId:'store-1',name:'new',balance:0,creditLimit:0,createdAt:timestamp,updatedAt:timestamp})
    await expect(restoreSameDeviceRecoveryBackup(backup,deviceId)).rejects.toThrow('سجلات محلية أحدث')
    expect(await db.customers.get('new-customer')).toMatchObject({name:'new'})
    expect(await db.stores.count()).toBe(1)
  })

  it('does not overwrite an edited surviving row with an older archive', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await db.stores.update('store-1',{name:'edited after export'})
    await expect(restoreSameDeviceRecoveryBackup(backup,deviceId)).rejects.toThrow('سجلات محلية أحدث')
    expect(await db.stores.get('store-1')).toMatchObject({name:'edited after export'})
  })

  it('يرفض هوية جهاز مختلفة قبل أي تغيير في قاعدة البيانات', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await db.stores.put({
      id: 'keep-store', storeId: 'keep-store', createdAt: timestamp, updatedAt: timestamp,
      name: 'بيانات يجب أن تبقى', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const result = await validateSameDeviceRecoveryBackup(backup, 'another-device')
    expect(result.valid).toBe(false)
    await expect(restoreSameDeviceRecoveryBackup(backup, 'another-device')).rejects.toThrow('لا تخص هوية هذا الجهاز')
    expect(await db.stores.get('keep-store')).toBeDefined()
  })

  it('يرفض تغيير بيانات النسخة بعد إنشاء بصمتها', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const tampered = {
      ...backup,
      tables: { ...backup.tables, stores: [{ ...(backup.tables.stores[0] as Record<string, unknown>), name: 'محتوى معدل' }] },
    }
    const result = await validateSameDeviceRecoveryBackup(tampered, deviceId)
    expect(result.valid).toBe(false)
    expect(result.message).toContain('بصمة')
  })

  it('يرفض النسخة الناقصة قبل مسح بيانات الجهاز الحالية', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const incomplete = { ...backup, tables: { ...backup.tables } }
    delete (incomplete.tables as Record<string, unknown[]>).productVariants
    await db.stores.put({
      id: 'keep-store', storeId: 'keep-store', createdAt: timestamp, updatedAt: timestamp,
      name: 'بيانات محفوظة', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await expect(restoreSameDeviceRecoveryBackup(incomplete, deviceId)).rejects.toThrow()
    expect(await db.stores.get('keep-store')).toBeDefined()
  })

  it('refuses an older recovery archive that would discard a newly queued event', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const event = {
      id: 'new-event', storeId: 'store-1', eventType: 'customer.created' as const,
      idempotencyKey: 'new-event-key', payload: { customer: { id: 'new-customer' } },
      status: 'pending' as const, attempts: 0, nextAttemptAt: timestamp,
      createdAt: timestamp, updatedAt: timestamp,
    }
    await db.syncOutbox.add(event)
    await expect(restoreSameDeviceRecoveryBackup(backup, deviceId)).rejects.toThrow('عمليات محلية أحدث')
    expect(await db.syncOutbox.get(event.id)).toEqual(event)
    expect(await db.stores.get('store-1')).toBeDefined()
  })

  it('refuses an older recovery archive that would discard a durable intent', async () => {
    await seedStore()
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    const intent = {
      id: 'new-intent', storeId: 'store-1', operationType: 'sale',
      idempotencyKey: 'new-intent-key', fingerprint: '{}', payload: {},
      executionState: 'executing' as const, createdAt: timestamp, updatedAt: timestamp,
    }
    await db.operationIntents.add(intent)
    await expect(restoreSameDeviceRecoveryBackup(backup, deviceId)).rejects.toThrow('عمليات محلية أحدث')
    expect(await db.operationIntents.get(intent.id)).toEqual(intent)
  })

  it('refuses recovery while a live worker holds an unexpired lease even when archived', async () => {
    await seedStore()
    const event = {
      id: 'active-event', storeId: 'store-1', eventType: 'customer.created' as const,
      idempotencyKey: 'active-event-key', payload: { customer: { id: 'new-customer' } },
      status: 'processing' as const, attempts: 0, nextAttemptAt: timestamp,
      leaseToken: 'active-token', leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      createdAt: timestamp, updatedAt: timestamp,
    }
    await db.syncOutbox.add(event)
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await expect(restoreSameDeviceRecoveryBackup(backup, deviceId)).rejects.toThrow('مزامنة قيد التنفيذ')
    expect(await db.syncOutbox.get(event.id)).toEqual(event)
  })

  it('يستعيد كل الجداول ويحافظ على هوية الأحداث ويعيد processing إلى pending', async () => {
    await seedStore()
    await db.products.put({
      id: 'product-1', storeId: 'store-1', createdAt: timestamp, updatedAt: timestamp,
      name: 'منتج', quantity: 5, unit: 'piece', unitsPerCarton: 1, stockValue: 500,
      lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 1, archived: false,
    })
    await db.productVariants.put({
      id: 'variant-1', storeId: 'store-1', productId: 'product-1',
      createdAt: timestamp, updatedAt: timestamp, attributes: {}, quantity: 2,
      stockValue: 200, unitCost: 100, retailPrice: 150, wholesalePrice: 130,
      reorderLevel: 0, archived: false,
    })
    await db.employees.put({
      id: 'employee-1', storeId: 'store-1', createdAt: timestamp, updatedAt: timestamp,
      fullName: 'موظف', status: 'active',
    })
    await db.syncOutbox.put({
      id: 'event-1', storeId: 'store-1', eventType: 'sale.created',
      idempotencyKey: 'stable-key-1', payload: { saleId: 'sale-1' }, status: 'processing',
      attempts: 3, nextAttemptAt: timestamp, leaseExpiresAt: '2026-12-10T10:00:30.000Z',
      leaseToken: 'old-lease', createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncOutbox.put({
      id: 'event-conflict', storeId: 'store-1', eventType: 'product.updated',
      idempotencyKey: 'stable-key-conflict', payload: { productId: 'product-1' }, status: 'conflict',
      attempts: 2, nextAttemptAt: timestamp, failureCategory: 'business_conflict',
      createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncEntityMappings.put({
      id: 'mapping-1', storeId: 'store-1', entityType: 'product',
      localId: 'product-1', remoteId: 'remote-product-1', createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncCursors.put({ storeId: 'store-1', revision: 17, updatedAt: timestamp })
    await db.operationIntents.put({
      id: 'intent-1', storeId: 'store-1', operationType: 'sale', fingerprint: 'fingerprint',
      idempotencyKey: 'intent-key', payload: { total: 150 }, executionState: 'needs_review',
      createdAt: timestamp, updatedAt: timestamp,
    })

    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await db.products.clear()
    await db.productVariants.clear()
    await db.employees.clear()
    await db.syncOutbox.clear()
    await db.syncEntityMappings.clear()
    await db.syncCursors.clear()
    await db.operationIntents.clear()

    const restoredCount = await restoreSameDeviceRecoveryBackup(backup, deviceId)
    expect(restoredCount).toBeGreaterThan(0)
    expect(await db.products.get('product-1')).toBeDefined()
    expect(await db.productVariants.get('variant-1')).toBeDefined()
    expect(await db.employees.get('employee-1')).toBeDefined()

    const pending = await db.syncOutbox.get('event-1')
    expect(pending).toMatchObject({
      id: 'event-1', idempotencyKey: 'stable-key-1', status: 'pending',
      attempts: 3, payload: { saleId: 'sale-1' },
    })
    expect(pending?.leaseExpiresAt).toBeUndefined()
    expect(pending?.leaseToken).toBeUndefined()
    expect(await db.syncOutbox.get('event-conflict')).toMatchObject({ status: 'conflict' })
    expect(await db.syncEntityMappings.get('mapping-1')).toBeDefined()
    expect(await db.syncCursors.get('store-1')).toMatchObject({ revision: 17 })
    expect(await db.operationIntents.get('intent-1')).toMatchObject({ executionState: 'needs_review' })
  })
})

it('E13 retains note and legacy absence through a same-device archive', async () => {
    await seedStore()
    await db.customers.add({id:'note-customer',storeId:'store-1',name:'عميل',balance:50,creditLimit:0,createdAt:timestamp,updatedAt:timestamp})
    await db.debts.add({id:'note-debt',storeId:'store-1',partyType:'customer',partyId:'note-customer',referenceId:'store-1',originalAmount:30,remainingAmount:30,dateKey:'2026-12-10',settled:false,note:'ملاحظة محفوظة',createdAt:timestamp,updatedAt:timestamp})
    await db.debts.add({id:'legacy-debt',storeId:'store-1',partyType:'customer',partyId:'note-customer',referenceId:'store-1',originalAmount:20,remainingAmount:20,dateKey:'2026-12-10',settled:false,createdAt:timestamp,updatedAt:timestamp})
    const backup = await createSameDeviceRecoveryBackup(deviceId)
    await db.debts.clear()
    await restoreSameDeviceRecoveryBackup(backup,deviceId)
    expect(await db.debts.get('note-debt')).toMatchObject({note:'ملاحظة محفوظة',remainingAmount:30})
    expect((await db.debts.get('legacy-debt'))?.note).toBeUndefined()
    expect((await db.customers.get('note-customer'))?.balance).toBe(50)
})

import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../data/db'
import { completeFirstRun } from './setup'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('معالج أول تشغيل', () => {
  it('يحفظ المحل والأرصدة الافتتاحية من دون مبيعات أو ربح', async () => {
    const store = await completeFirstRun({
      storeName: 'محل اليمن',
      activity: 'grocery',
      openingCash: '٢٠٠٠',
      inventory: [
        { name: 'سكر', quantity: '10', costPerUnit: '100', retailPrice: '150' },
        { name: 'شاي', quantity: '5', costPerUnit: '200', retailPrice: '250' },
      ],
      customerDebts: [{ name: 'أحمد', amount: '300' }],
      supplierDebts: [{ name: 'المورد العام', amount: '500' }],
      idempotencyKey: 'setup-test-1',
      storeId: 'test-store-id',
      ownerUserId: 'test-user-id',
      dateKey: '2026-12-06',
    })

    expect(store.onboardingCompleted).toBe(true)
    expect(store.currencyCode).toBe('YER')
    expect(store.syncStatus).toBe('pending_link')
    const cash = await db.cashAccounts.where('storeId').equals(store.id).first()
    expect(cash?.balance).toBe(2000)
    expect(cash?.openingBalance).toBe(2000)

    const products = await db.products.where('storeId').equals(store.id).toArray()
    expect(products).toHaveLength(2)
    expect(products.find((item) => item.name === 'سكر')).toMatchObject({
      quantity: 10,
      stockValue: 1000,
      lastKnownCost: 100,
    })

    const customer = await db.customers.where('storeId').equals(store.id).first()
    expect(customer?.balance).toBe(300)
    const supplier = await db.suppliers.where('storeId').equals(store.id).first()
    expect(supplier?.balance).toBe(500)

    const stockMovements = await db.stockMovements.where('storeId').equals(store.id).toArray()
    expect(stockMovements).toHaveLength(2)
    expect(stockMovements.reduce((sum, movement) => sum + movement.quantityChange, 0)).toBe(15)
    expect(stockMovements.reduce((sum, movement) => sum + movement.costImpact, 0)).toBe(2_000)

    const cashMovements = await db.cashMovements.where('storeId').equals(store.id).toArray()
    expect(cashMovements.reduce(
      (sum, movement) => sum + (movement.direction === 'in' ? movement.amount : -movement.amount),
      0,
    )).toBe(cash?.balance)

    const events = await db.syncOutbox.where('storeId').equals(store.id).toArray()
    expect(events).toHaveLength(7)
    expect(events.filter((event) => event.eventType === 'product.created')).toHaveLength(2)
    expect(events.filter((event) => event.eventType === 'customer.created')).toHaveLength(1)
    expect(events.filter((event) => event.eventType === 'supplier.created')).toHaveLength(1)
    expect(events.filter((event) => event.eventType === 'debt.opening_created')).toHaveLength(2)
    expect(events.filter((event) => event.eventType === 'cash.opening_created')).toHaveLength(1)
    const customerEvent = events.find((event) => event.eventType === 'customer.created')
    const supplierEvent = events.find((event) => event.eventType === 'supplier.created')
    const openingDebtEvents = events.filter((event) => event.eventType === 'debt.opening_created')
    expect(customerEvent?.payload).not.toHaveProperty('openingDebt')
    expect(supplierEvent?.payload).not.toHaveProperty('openingDebt')
    expect(openingDebtEvents.map((event) => (event.payload.debt as { originalAmount: number }).originalAmount).sort()).toEqual([300, 500])
    expect(events.every((event) => event.payload.schemaVersion === 1)).toBe(true)

    const sales = await db.sales.where('storeId').equals(store.id).count()
    expect(sales).toBe(0)
  })

  it('ينشئ مطعماً محلياً بنوع النشاط restaurant', async () => {
    const store = await completeFirstRun({
      storeName: 'مطعم المذاق',
      activity: 'restaurant',
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'restaurant-first-run-store',
      ownerUserId: 'restaurant-first-run-owner',
      idempotencyKey: 'restaurant-first-run-key',
    })
    expect(store).toMatchObject({ name: 'مطعم المذاق', activity: 'restaurant', onboardingCompleted: true })
  })

  it('يعيد نفس المحل المحلي عند تكرار المفتاح ولا ينشئ سجلاً ثانياً', async () => {
    const input = {
      storeName: 'محل اختبار التكرار',
      activity: 'mixed' as const,
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'stable-local-store-id',
      ownerUserId: 'test-user-id',
      idempotencyKey: 'setup-idempotent-retry',
    }
    const first = await completeFirstRun(input)
    const repeated = await completeFirstRun(input)

    expect(first.id).toBe('stable-local-store-id')
    expect(repeated.id).toBe(first.id)
    expect(repeated.syncStatus).toBe('pending_link')
    expect(await db.stores.count()).toBe(1)
    expect(await db.cashAccounts.where('storeId').equals(first.id).count()).toBe(1)
  })

  it('يرفض إعادة استخدام مفتاح الإعداد لمعرّف محل مختلف', async () => {
    const original = await completeFirstRun({
      storeName: 'المحل الأصلي',
      activity: 'grocery',
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'identity-store-original',
      ownerUserId: 'identity-owner',
      idempotencyKey: 'identity-reuse-store-id',
    })

    await expect(completeFirstRun({
      storeName: 'محل مختلف',
      activity: 'mixed',
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'identity-store-different',
      ownerUserId: 'identity-owner',
      idempotencyKey: 'identity-reuse-store-id',
    })).rejects.toThrow('مفتاح منع التكرار مستخدم لمحل أو حساب مختلف')

    expect(await db.stores.get(original.id)).toMatchObject({ name: 'المحل الأصلي', ownerUserId: 'identity-owner' })
    expect(await db.stores.count()).toBe(1)
  })

  it('يرفض إعادة استخدام مفتاح الإعداد للمحل نفسه من حساب مالك مختلف', async () => {
    const original = await completeFirstRun({
      storeName: 'محل المالك الأول',
      activity: 'grocery',
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'identity-shared-store',
      ownerUserId: 'identity-owner-first',
      idempotencyKey: 'identity-reuse-owner-id',
    })

    await expect(completeFirstRun({
      storeName: 'محاولة حساب آخر',
      activity: 'mixed',
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'identity-shared-store',
      ownerUserId: 'identity-owner-second',
      idempotencyKey: 'identity-reuse-owner-id',
    })).rejects.toThrow('مفتاح منع التكرار مستخدم لمحل أو حساب مختلف')

    expect(await db.stores.get(original.id)).toMatchObject({ name: 'محل المالك الأول', ownerUserId: 'identity-owner-first' })
    expect(await db.stores.count()).toBe(1)
  })

  it('يرفض إعادة استخدام المفتاح والهوية نفسيهما مع اختلاف بيانات الإعداد', async () => {
    const original = await completeFirstRun({
      storeName: 'محل النسخة الأولى',
      activity: 'grocery',
      openingCash: 1000,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'payload-fingerprint-store',
      ownerUserId: 'payload-fingerprint-owner',
      idempotencyKey: 'payload-fingerprint-key',
    })

    await expect(completeFirstRun({
      storeName: 'اسم مختلف بنفس المفتاح',
      activity: 'grocery',
      openingCash: 1000,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'payload-fingerprint-store',
      ownerUserId: 'payload-fingerprint-owner',
      idempotencyKey: 'payload-fingerprint-key',
    })).rejects.toThrow('بيانات إعداد مختلفة')

    expect(await db.stores.get(original.id)).toMatchObject({ name: 'محل النسخة الأولى' })
    expect(await db.stores.count()).toBe(1)
    expect(await db.cashAccounts.where('storeId').equals(original.id).count()).toBe(1)
  })

  it('يرفض سجل عملية إعداد يشير إلى محل محلي مفقود', async () => {
    await db.operations.put({
      id: 'orphaned-setup-operation',
      storeId: 'setup',
      dateKey: '2026-12-09',
      operation: 'opening',
      idempotencyKey: 'orphaned-setup-key',
      referenceId: 'missing-local-store',
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    })

    await expect(completeFirstRun({
      storeName: 'محل اختبار السجل المفقود',
      activity: 'grocery',
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'missing-local-store',
      ownerUserId: 'test-user-id',
      idempotencyKey: 'orphaned-setup-key',
    })).rejects.toThrow('المحل المرتبط به غير موجود')

    expect(await db.stores.count()).toBe(0)
    expect(await db.cashAccounts.count()).toBe(0)
  })

  it('يرفض استخدام storeId موجود مع مفتاح إعداد مختلف دون الكتابة فوق المحل', async () => {
    const original = await completeFirstRun({
      storeName: 'المحل الأصلي',
      activity: 'grocery',
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'fixed-local-store-id',
      ownerUserId: 'test-user-id',
      idempotencyKey: 'original-setup-key',
    })

    await expect(completeFirstRun({
      storeName: 'محل آخر',
      activity: 'mixed',
      openingCash: 0,
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      storeId: 'fixed-local-store-id',
      ownerUserId: 'test-user-id',
      idempotencyKey: 'different-setup-key',
    })).rejects.toThrow('معرّف المحل مستخدم مسبقاً')

    expect((await db.stores.get(original.id))?.name).toBe('المحل الأصلي')
    expect(await db.stores.count()).toBe(1)
  })

  it('يتراجع عن تهيئة المحل محلياً إذا تعذر تسجيل حدث المزامنة', async () => {
    const add = vi.spyOn(db.syncOutbox, 'add').mockRejectedValueOnce(new Error('queue_failed'))
    await expect(completeFirstRun({
      storeName: 'محل اختبار',
      activity: 'mixed',
      openingCash: 1000,
      inventory: [{ name: 'سكر', quantity: 2, costPerUnit: 100 }],
      customerDebts: [],
      supplierDebts: [],
      idempotencyKey: 'setup-test-rollback',
      storeId: 'test-store-id',
      ownerUserId: 'test-user-id',
    })).rejects.toThrow('queue_failed')
    expect(await db.stores.count()).toBe(0)
    expect(await db.products.count()).toBe(0)
    expect(await db.cashAccounts.count()).toBe(0)
    expect(await db.syncOutbox.count()).toBe(0)
    add.mockRestore()
  })

  it('يرفض رصيدًا افتتاحيًا سالبًا ويدعم الأرقام العربية', async () => {
    await expect(completeFirstRun({
      storeName: 'محل اختبار',
      activity: 'mixed',
      openingCash: '-100',
      inventory: [],
      customerDebts: [],
      supplierDebts: [],
      idempotencyKey: 'setup-test-negative',
      storeId: 'test-store-id',
      ownerUserId: 'test-user-id',
    })).rejects.toThrow('رصيد الصندوق الافتتاحي لا يمكن أن يكون سالباً')
  })
})

it('يستعيد الصيدلية دون مخزون مجهول التشغيلات', async () => {
  const input = {
    storeName: 'صيدلية اختبار', activity: 'pharmacy' as const, openingCash: 0,
    storeId: crypto.randomUUID(), ownerUserId: crypto.randomUUID(),
    idempotencyKey: crypto.randomUUID(), inventory: [], customerDebts: [], supplierDebts: [],
  }
  await completeFirstRun(input)
  db.close()
  await db.open()
  expect(await completeFirstRun(input)).toMatchObject({ activity: 'pharmacy', preventNegativeStock: true })
  await expect(completeFirstRun({ ...input, inventory: [{ name: 'اختبار', quantity: 1, costPerUnit: 1 }] })).rejects.toThrow('تشغيلة')
})

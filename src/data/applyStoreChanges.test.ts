import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { applyStoreChangeTransaction } from './applyStoreChanges'
import type { StoreChangeTransaction } from './storeChanges'

const storeId = '10000000-0000-4000-8000-000000000191'
const remoteProductId = '20000000-0000-4000-8000-000000000191'
const localProductId = 'local-product-191'
const at = '2026-12-08T12:00:00.000Z'

function tx(revision: number, entityType: string, entityId: string, rowData: Record<string, unknown>): StoreChangeTransaction {
  return {
    revision,
    transactionId: revision + 100,
    committedAt: at,
    changes: [{
      sequenceNo: 1,
      entityType: entityType as StoreChangeTransaction['changes'][number]['entityType'],
      entityId,
      operation: 'upsert',
      rowData,
    }],
  }
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  await db.stores.add({
    id: storeId, storeId, name: 'محل الاختبار', activity: 'mixed',
    role: 'owner', preventNegativeStock: true, createdAt: at, updatedAt: at,
  })
  await db.syncCursors.add({ storeId, revision: 0, updatedAt: at })
})

describe('تطبيق سجل التغييرات على قاعدة الجهاز', () => {
  it('يحافظ على صلاحية العضو الحالية عند تحديث بيانات المحل من سجل التغييرات', async () => {
    await db.stores.update(storeId, { role: 'cashier' })

    await applyStoreChangeTransaction(storeId, tx(1, 'store', storeId, {
      id: storeId, name: 'اسم محل محدث', activity: 'mixed',
      prevent_negative_stock: true, created_at: at, updated_at: at,
    }))

    expect(await db.stores.get(storeId)).toMatchObject({
      name: 'اسم محل محدث',
      role: 'cashier',
    })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يحدّث السجل المرتبط بالمعرّف المحلي ولا ينشئ نسخة مكررة', async () => {
    await db.products.add({
      id: localProductId, storeId, name: 'اسم قديم', quantity: 4, unit: 'piece',
      unitsPerCarton: 1, stockValue: 400, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: at, updatedAt: at,
    })
    await db.syncEntityMappings.add({
      id: 'mapping-product-191', storeId, entityType: 'product',
      localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
    })

    const result = await applyStoreChangeTransaction(storeId, tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'اسم جديد', quantity: 9,
      unit: 'piece', units_per_carton: 1, stock_value: 900, last_known_cost: 100,
      retail_price: 170, wholesale_price: 140, reorder_level: 0, archived: false,
      created_at: at, updated_at: at,
    }))

    expect(result).toBe('applied')
    expect(await db.products.count()).toBe(1)
    expect(await db.products.get(localProductId)).toMatchObject({ name: 'اسم جديد', quantity: 9 })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('deduplicates identity mappings when one remote row changes twice in one transaction', async () => {
    const transaction: StoreChangeTransaction = {
      revision: 1, transactionId: 101, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'product', entityId: remoteProductId, operation: 'upsert',
          rowData: {
            id: remoteProductId, store_id: storeId, name: 'اسم وسيط',
            quantity: 5, unit: 'piece', units_per_carton: 1, stock_value: 500,
            last_known_cost: 100, retail_price: 150, wholesale_price: 130,
            reorder_level: 0, archived: false, created_at: at, updated_at: at,
          },
        },
        {
          sequenceNo: 2, entityType: 'product', entityId: remoteProductId, operation: 'upsert',
          rowData: {
            id: remoteProductId, store_id: storeId, name: 'الاسم النهائي',
            quantity: 4, unit: 'piece', units_per_carton: 1, stock_value: 400,
            last_known_cost: 100, retail_price: 150, wholesale_price: 130,
            reorder_level: 0, archived: false, created_at: at, updated_at: at,
          },
        },
      ],
    }

    await applyStoreChangeTransaction(storeId, transaction)

    expect(await db.products.get(remoteProductId)).toMatchObject({ name: 'الاسم النهائي', quantity: 4 })
    expect(await db.syncEntityMappings.where('[storeId+entityType+localId]')
      .equals([storeId, 'product', remoteProductId]).count()).toBe(1)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يركب أسطر البيع على الفاتورة حتى لو وصل سطرها قبل رأس الفاتورة', async () => {
    const saleId = '40000000-0000-4000-8000-000000000191'
    const saleLineId = '50000000-0000-4000-8000-000000000191'
    await db.syncEntityMappings.add({
      id: 'mapping-product-line-191', storeId, entityType: 'product',
      localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
    })
    await db.products.add({
      id: localProductId, storeId, name: 'منتج', quantity: 5, unit: 'piece',
      unitsPerCarton: 1, stockValue: 500, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: at, updatedAt: at,
    })
    const transaction: StoreChangeTransaction = {
      revision: 1, transactionId: 101, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'saleLine', entityId: saleLineId,
          operation: 'upsert',
          rowData: {
            id: saleLineId, store_id: storeId, sale_id: saleId,
            product_id: remoteProductId, quantity: 2, entered_quantity: 2,
            entered_unit: 'piece', unit_price: 150, line_total: 300,
            cost: 200, cost_known: true, created_at: at,
          },
        },
        {
          sequenceNo: 2, entityType: 'sale', entityId: saleId,
          operation: 'upsert',
          rowData: {
            id: saleId, store_id: storeId, date_key: '2026-12-08',
            subtotal: 300, discount: 0, total: 300, cash_paid: 300,
            credit_paid: 0, status: 'confirmed', idempotency_key: 'sale-191',
            created_at: at, updated_at: at,
          },
        },
      ],
    }

    await applyStoreChangeTransaction(storeId, transaction)

    expect(await db.sales.get(saleId)).toMatchObject({
      total: 300,
      lines: [{
        lineId: saleLineId, productId: localProductId, quantity: 2,
        unitPrice: 150, lineTotal: 300, cost: 200, costKnown: true,
      }],
    })
    expect(await db.syncEntityMappings.where('entityType').equals('saleLine').count()).toBe(1)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يركب سطر الشراء باستخدام تكلفة الوحدة الصحيحة', async () => {
    const purchaseId = '41000000-0000-4000-8000-000000000191'
    const lineId = '51000000-0000-4000-8000-000000000191'
    await db.syncEntityMappings.add({
      id: 'mapping-product-purchase-191', storeId, entityType: 'product',
      localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
    })
    const transaction: StoreChangeTransaction = {
      revision: 1, transactionId: 101, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'purchase', entityId: purchaseId, operation: 'upsert',
          rowData: {
            id: purchaseId, store_id: storeId, date_key: '2026-12-08',
            total: 200, cash_paid: 200, credit_paid: 0,
            status: 'confirmed', idempotency_key: 'purchase-191',
            created_at: at, updated_at: at,
          },
        },
        {
          sequenceNo: 2, entityType: 'purchaseLine', entityId: lineId, operation: 'upsert',
          rowData: {
            id: lineId, store_id: storeId, purchase_id: purchaseId,
            product_id: remoteProductId, quantity: 2, entered_quantity: 2,
            entered_unit: 'piece', unit_cost: 100, line_total: 200, created_at: at,
          },
        },
      ],
    }

    await applyStoreChangeTransaction(storeId, transaction)

    expect(await db.purchases.get(purchaseId)).toMatchObject({
      total: 200,
      lines: [{
        lineId, productId: localProductId, quantity: 2, unitCost: 100, lineTotal: 200,
      }],
    })
  })

  it('يربط الدين بعميل وفاتورة محليين حتى لو اختلف ترتيب وصول الصفوف', async () => {
    const remoteCustomerId = '30000000-0000-4000-8000-000000000191'
    const localCustomerId = 'local-customer-191'
    const remoteSaleId = '40000000-0000-4000-8000-000000000192'
    const remoteDebtId = '60000000-0000-4000-8000-000000000191'
    await db.customers.add({
      id: localCustomerId, storeId, name: 'عميل', creditLimit: 0, balance: 300,
      createdAt: at, updatedAt: at,
    })
    await db.syncEntityMappings.add({
      id: 'mapping-customer-191', storeId, entityType: 'customer',
      localId: localCustomerId, remoteId: remoteCustomerId, createdAt: at, updatedAt: at,
    })

    const transaction: StoreChangeTransaction = {
      revision: 1, transactionId: 101, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'debt', entityId: remoteDebtId, operation: 'upsert',
          rowData: {
            id: remoteDebtId, store_id: storeId, party_type: 'customer',
            customer_id: remoteCustomerId, supplier_id: null, reference_id: remoteSaleId,
            original_amount: 300, remaining_amount: 300, date_key: '2026-12-08',
            settled: false, created_at: at, updated_at: at,
          },
        },
        {
          sequenceNo: 2, entityType: 'sale', entityId: remoteSaleId, operation: 'upsert',
          rowData: {
            id: remoteSaleId, store_id: storeId, customer_id: remoteCustomerId,
            date_key: '2026-12-08', subtotal: 300, discount: 0, total: 300,
            cash_paid: 0, credit_paid: 300, status: 'confirmed',
            idempotency_key: 'sale-credit-191', created_at: at, updated_at: at,
          },
        },
      ],
    }

    await applyStoreChangeTransaction(storeId, transaction)

    expect(await db.debts.get(remoteDebtId)).toMatchObject({
      partyId: localCustomerId, referenceId: remoteSaleId, remainingAmount: 300,
    })
    expect(await db.sales.get(remoteSaleId)).toMatchObject({ customerId: localCustomerId })
  })

  it('يوقف السحب إذا كانت هناك عملية محلية تنتظر الرفع ولا يحرك المؤشر', async () => {
    await db.syncOutbox.add({
      id: 'outbox-pending-191', storeId, eventType: 'product.updated',
      idempotencyKey: 'pending-191', payload: {}, status: 'pending', attempts: 0,
      nextAttemptAt: at, createdAt: at, updatedAt: at,
    })

    await expect(applyStoreChangeTransaction(storeId, tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'تحديث', created_at: at,
    }))).rejects.toThrow('ارفعها قبل تنزيل')
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
    expect(await db.products.count()).toBe(0)
  })

  it('does not revert product, variant, customer or supplier when their older revisions replay out of order', async () => {
    const productId = 'remote-product-order-191'
    const variantId = 'remote-variant-order-191'
    const customerId = 'remote-customer-order-191'
    const supplierId = 'remote-supplier-order-191'
    const rows = [
      tx(1, 'product', productId, {
        id: productId, store_id: storeId, name: 'منتج قديم',
        created_at: at, updated_at: at,
      }),
      tx(2, 'productVariant', variantId, {
        id: variantId, store_id: storeId, product_id: productId,
        sku: 'SKU-OLD', quantity: 0, stock_value: 0, unit_cost: 0,
        created_at: at, updated_at: at,
      }),
      tx(3, 'customer', customerId, {
        id: customerId, store_id: storeId, name: 'عميل قديم',
        created_at: at, updated_at: at,
      }),
      tx(4, 'supplier', supplierId, {
        id: supplierId, store_id: storeId, name: 'مورد قديم',
        created_at: at, updated_at: at,
      }),
      tx(5, 'product', productId, {
        id: productId, store_id: storeId, name: 'منتج أحدث',
        created_at: at, updated_at: '2026-12-10T10:05:00.000Z',
      }),
      tx(6, 'productVariant', variantId, {
        id: variantId, store_id: storeId, product_id: productId,
        sku: 'SKU-NEW', quantity: 0, stock_value: 0, unit_cost: 0,
        created_at: at, updated_at: '2026-12-10T10:06:00.000Z',
      }),
      tx(7, 'customer', customerId, {
        id: customerId, store_id: storeId, name: 'عميل أحدث',
        created_at: at, updated_at: '2026-12-10T10:07:00.000Z',
      }),
      tx(8, 'supplier', supplierId, {
        id: supplierId, store_id: storeId, name: 'مورد أحدث',
        created_at: at, updated_at: '2026-12-10T10:08:00.000Z',
      }),
    ]

    for (const transaction of rows) {
      expect(await applyStoreChangeTransaction(storeId, transaction)).toBe('applied')
    }
    for (const stale of rows.slice(0, 4)) {
      expect(await applyStoreChangeTransaction(storeId, stale)).toBe('already_applied')
    }

    expect(await db.products.get(productId)).toMatchObject({ name: 'منتج أحدث' })
    expect(await db.productVariants.get(variantId)).toMatchObject({ sku: 'SKU-NEW', productId })
    expect(await db.customers.get(customerId)).toMatchObject({ name: 'عميل أحدث' })
    expect(await db.suppliers.get(supplierId)).toMatchObject({ name: 'مورد أحدث' })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 8 })
  })

  it('ignores an older transaction arriving after a newer revision without reverting local data', async () => {
    const older = tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'نسخة أقدم',
      created_at: at, updated_at: at,
    })
    const newer = tx(2, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'النسخة الأحدث',
      created_at: at, updated_at: at,
    })

    expect(await applyStoreChangeTransaction(storeId, older)).toBe('applied')
    expect(await applyStoreChangeTransaction(storeId, newer)).toBe('applied')
    expect(await applyStoreChangeTransaction(storeId, older)).toBe('already_applied')

    expect(await db.products.get(remoteProductId)).toMatchObject({ name: 'النسخة الأحدث' })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 2 })
  })

  it('يرفض القفز فوق مراجعة مفقودة', async () => {
    await expect(applyStoreChangeTransaction(storeId, tx(2, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'تحديث', created_at: at,
    }))).rejects.toThrow('فجوة في تسلسل')
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('يرفض حذف سجل بدلاً من حذف بيانات محاسبية بصمت', async () => {
    const deletion = tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, created_at: at,
    })
    deletion.changes[0].operation = 'delete'
    await expect(applyStoreChangeTransaction(storeId, deletion))
      .rejects.toThrow('أوقفنا المزامنة لحماية')
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('يحذف السلة المعلقة فقط عند وصول tombstone من الخادم', async () => {
    const cartId = '70000000-0000-4000-8000-000000000191'
    await db.suspendedCarts.add({
      id: cartId, storeId, name: 'سلة مؤجلة', lines: [], discount: 0,
      suspendedAt: at, createdAt: at, updatedAt: at,
    })
    const deletion = tx(1, 'suspendedCart', cartId, {
      id: cartId, store_id: storeId, name: 'سلة مؤجلة',
      created_at: at, updated_at: at,
    })
    deletion.changes[0].operation = 'delete'

    await applyStoreChangeTransaction(storeId, deletion)

    expect(await db.suspendedCarts.get(cartId)).toBeUndefined()
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يرفض تشغيل السحب على جهاز لم يكتمل bootstrap الخاص به', async () => {
    await db.syncCursors.delete(storeId)
    await expect(applyStoreChangeTransaction(storeId, tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'تحديث', created_at: at,
    }))).rejects.toThrow('نقطة استعادة آمنة')
  })
})

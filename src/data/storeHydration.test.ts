import 'fake-indexeddb/auto'
import { saveProduct } from '../domain/products'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { hydrateEmptyStoreFromSnapshot } from './storeHydration'
import type { StoreSnapshot, SnapshotRow } from './storeSnapshot'

const storeId = '10000000-0000-4000-8000-000000000141'
const productId = '20000000-0000-4000-8000-000000000141'

function row(ordinal: number, entity_type: string, row_data: Record<string, unknown>): SnapshotRow {
  return { ordinal, entity_type, entity_id: String(row_data.id), row_data }
}

function snapshot(rows: SnapshotRow[]): StoreSnapshot {
  return {
    snapshotId: 'snapshot-restore-141',
    storeId,
    totalRows: rows.length,
    baseRevision: 23,
    rows,
    createdAt: '2026-12-08T10:00:00.000Z',
    expiresAt: '2026-12-09T10:00:00.000Z',
  }
}

function minimalSnapshot() {
  return snapshot([
    row(1,'store',{
      id:storeId,name:'محل الاستعادة',activity:'mixed',role:'owner',
      owner_user_id:'owner-141',prevent_negative_stock:true,
      onboarding_completed:true,created_at:'2026-12-08T09:00:00.000Z',
      updated_at:'2026-12-08T09:00:00.000Z',
    }),
    row(2,'product',{
      id:productId,store_id:storeId,name:'منتج مستعاد',quantity:7,unit:'piece',
      units_per_carton:12,stock_value:700,last_known_cost:100,
      retail_price:150,wholesale_price:130,reorder_level:1,archived:false,
      created_at:'2026-12-08T09:01:00.000Z',updated_at:'2026-12-08T09:01:00.000Z',
    }),
    row(3,'customer',{
      id:'30000000-0000-4000-8000-000000000141',store_id:storeId,
      name:'عميل مستعاد',credit_limit:0,balance:0,
      created_at:'2026-12-08T09:02:00.000Z',updated_at:'2026-12-08T09:02:00.000Z',
    }),
    row(4,'syncEntityMapping',{
      id:'60000000-0000-4000-8000-000000000141',store_id:storeId,
      entity_type:'product',local_entity_id:'local-product-141',
      remote_entity_id:productId,source_event_key:'catalog-product-create-141',
      created_by:'owner-141',created_at:'2026-12-08T09:02:30.000Z',
      updated_at:'2026-12-08T09:02:30.000Z',
    }),
    row(5,'suspendedCart',{
      id:'70000000-0000-4000-8000-000000000141',store_id:storeId,
      name:'سلة معلقة',lines:[{productId:'local-product-141',quantity:2,unit:'piece',unitPrice:150}],
      discount:0,customer_id:null,suspended_at:'2026-12-08T09:03:00.000Z',
      created_at:'2026-12-08T09:03:00.000Z',updated_at:'2026-12-08T09:03:00.000Z',
    }),
  ])
}

const variantId = '21000000-0000-4000-8000-000000000141'
const otherProductId = '20000000-0000-4000-8000-000000000142'

function snapshotWithInventoryVariantReferences(): StoreSnapshot {
  const value = minimalSnapshot()
  const suspendedCart = value.rows.find((item) => item.entity_type === 'suspendedCart')
  if (!suspendedCart) throw new Error('missing suspended cart fixture')
  suspendedCart.row_data.lines = [{
    productId: 'local-product-141', variantId: 'local-variant-141',
    quantity: 1, unit: 'piece', unitPrice: 150,
  }]
  value.rows.push(
    row(6,'productVariant',{
      id:variantId,store_id:storeId,product_id:productId,
      attributes:{color:'أحمر'},quantity:2,stock_value:200,unit_cost:100,
      retail_price:150,wholesale_price:130,reorder_level:0,archived:false,
      created_at:'2026-12-08T09:05:00.000Z',updated_at:'2026-12-08T09:05:00.000Z',
    }),
    row(7,'stockMovement',{
      id:'80000000-0000-4000-8000-000000000141',store_id:storeId,
      product_id:productId,variant_id:variantId,movement_type:'adjustment',
      reference_id:productId,quantity_change:-1,cost_impact:100,
      created_at:'2026-12-08T09:06:00.000Z',updated_at:'2026-12-08T09:06:00.000Z',
    }),
    row(8,'stockCount',{
      id:'81000000-0000-4000-8000-000000000141',store_id:storeId,
      product_id:productId,variant_id:variantId,date_key:'2026-12-08',
      system_quantity:3,counted_quantity:2,difference:-1,
      created_at:'2026-12-08T09:07:00.000Z',updated_at:'2026-12-08T09:07:00.000Z',
    }),
    row(9,'damage',{
      id:'82000000-0000-4000-8000-000000000141',store_id:storeId,
      product_id:productId,variant_id:variantId,quantity:1,cost_impact:100,
      reason:'تالف',created_at:'2026-12-08T09:08:00.000Z',
      updated_at:'2026-12-08T09:08:00.000Z',
    }),
    row(10,'syncEntityMapping',{
      id:'61000000-0000-4000-8000-000000000141',store_id:storeId,
      entity_type:'productVariant',local_entity_id:'local-variant-141',
      remote_entity_id:variantId,source_event_key:'variant-create-141',
      created_by:'owner-141',created_at:'2026-12-08T09:08:30.000Z',
      updated_at:'2026-12-08T09:08:30.000Z',
    }),
  )
  value.totalRows = value.rows.length
  return value
}

function snapshotWithEmployeeLedger(): StoreSnapshot {
  const value = minimalSnapshot()
  value.rows.push(
    row(6, 'employee', {
      id: '91000000-0000-4000-8000-000000000141', store_id: storeId,
      full_name: 'موظف مستعاد', status: 'active',
      created_at: '2026-12-08T09:10:00.000Z', updated_at: '2026-12-08T09:10:00.000Z',
    }),
    row(7, 'employeePayTerm', {
      id: '92000000-0000-4000-8000-000000000141', store_id: storeId,
      employee_id: '91000000-0000-4000-8000-000000000141',
      frequency: 'monthly', amount_yer: 30000, work_unit: 'day',
      standard_units_per_period: 26, effective_from: '2026-01-01',
      effective_to: null, created_at: '2026-12-08T09:10:00.000Z',
      updated_at: '2026-12-08T09:10:00.000Z',
    }),
    row(8, 'employeeWorkEntry', {
      id: '93000000-0000-4000-8000-000000000141', store_id: storeId,
      employee_id: '91000000-0000-4000-8000-000000000141',
      pay_term_id: '92000000-0000-4000-8000-000000000141',
      work_date: '2026-12-08', work_unit: 'day', quantity: 1,
      status: 'approved', approved_by: 'owner-141',
      approved_at: '2026-12-08T09:11:00.000Z',
      idempotency_key: 'employee-work-key-141',
      created_at: '2026-12-08T09:10:00.000Z', updated_at: '2026-12-08T09:11:00.000Z',
    }),
    row(9, 'employeeLedgerEntry', {
      id: '94000000-0000-4000-8000-000000000141', store_id: storeId,
      employee_id: '91000000-0000-4000-8000-000000000141',
      movement_type: 'wage_accrual', amount_yer: 1154,
      payable_delta: 1154, advance_balance_delta: 0,
      date_key: '2026-12-08', period_start: '2026-12-08',
      period_end: '2026-12-08',
      work_entry_id: '93000000-0000-4000-8000-000000000141',
      related_entry_id: null, reversal_of_id: null,
      description: 'استحقاق عمل معتمد', reason: null,
      idempotency_key: 'employee-ledger-key-141',
      created_at: '2026-12-08T09:11:00.000Z', updated_at: '2026-12-08T09:11:00.000Z',
    }),
  )
  value.totalRows = value.rows.length
  return value
}

function snapshotWithReversedEmployeeWork(): StoreSnapshot {
  const value = snapshotWithEmployeeLedger()
  const work = value.rows.find((item) => item.entity_type === 'employeeWorkEntry')
  if (!work) throw new Error('missing employee work fixture')
  work.row_data.status = 'reversed'
  work.row_data.reversed_by_ledger_entry_id = '95000000-0000-4000-8000-000000000141'
  value.rows.push(row(10, 'employeeLedgerEntry', {
    id: '95000000-0000-4000-8000-000000000141', store_id: storeId,
    employee_id: '91000000-0000-4000-8000-000000000141',
    movement_type: 'reversal', amount_yer: 1154,
    payable_delta: -1154, advance_balance_delta: 0,
    date_key: '2026-12-08', related_entry_id: '94000000-0000-4000-8000-000000000141',
    reversal_of_id: '94000000-0000-4000-8000-000000000141',
    description: 'عكس حركة سابقة', reason: 'تصحيح',
    idempotency_key: 'employee-reversal-key-141',
    created_at: '2026-12-08T09:12:00.000Z', updated_at: '2026-12-08T09:12:00.000Z',
  }))
  value.totalRows = value.rows.length
  return value
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('استعادة محل إلى جهاز فارغ', () => {
  it('normalizes optional SQL null prices on snapshot restore and permits editing', async () => {
    const fixture = minimalSnapshot()
    const productRow = fixture.rows.find(row => row.entity_type === 'product')!
    productRow.row_data.retail_price_half_kg = null
    productRow.row_data.retail_price_quarter_kg = 0
    await hydrateEmptyStoreFromSnapshot(fixture)
    const product = await db.products.get(productId)
    expect(product?.retailPriceHalfKg).toBeUndefined()
    expect(product?.retailPriceQuarterKg).toBe(0)
    if (!product) throw new Error('missing restored product')
    await expect(saveProduct(storeId, { ...product, retailPrice: 180 }, product.id))
      .resolves.toMatchObject({ retailPrice: 180, retailPriceQuarterKg: 0 })
  })

  it('does not replace an existing cursor even when no business rows are present', async () => {
    const cursor = { storeId, revision: 100, updatedAt: '2026-12-08T08:00:00.000Z' }
    await db.syncCursors.add(cursor)
    await expect(hydrateEmptyStoreFromSnapshot(minimalSnapshot())).rejects.toThrow('يوجد مؤشر مزامنة')
    expect(await db.syncCursors.get(storeId)).toEqual(cursor)
    expect(await db.products.get(productId)).toBeUndefined()
    expect(await db.stores.get(storeId)).toBeUndefined()
  })

  it('preserves a pending operation intent and rejects snapshot hydration atomically', async () => {
    const at = '2026-12-08T08:00:00.000Z'
    const intent = {
      id: crypto.randomUUID(), storeId, operationType: 'sale',
      fingerprint: '{}', idempotencyKey: crypto.randomUUID(), payload: {},
      executionState: 'executing' as const, createdAt: at, updatedAt: at,
    }
    await db.operationIntents.add(intent)
    await expect(hydrateEmptyStoreFromSnapshot(minimalSnapshot())).rejects.toThrow('توجد بيانات محلية')
    expect(await db.operationIntents.get(intent.id)).toEqual(intent)
    expect(await db.stores.get(storeId)).toBeUndefined()
    expect(await db.products.get(productId)).toBeUndefined()
    expect(await db.syncCursors.get(storeId)).toBeUndefined()
  })

  it('يستعيد تعريف المحل والكتالوج داخل معاملة محلية واحدة', async () => {
    const result = await hydrateEmptyStoreFromSnapshot(minimalSnapshot())

    expect(result.counts).toMatchObject({ products: 1, customers: 1 })
    expect(await db.stores.get(storeId)).toMatchObject({ id: storeId, storeId, role: 'owner', syncStatus: 'linked' })
    expect(await db.products.get(productId)).toMatchObject({ name: 'منتج مستعاد', quantity: 7, storeId })
    expect(await db.customers.where('storeId').equals(storeId).count()).toBe(1)
    expect(await db.syncEntityMappings.count()).toBe(2)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 23 })
    expect(await db.syncEntityMappings.where('remoteId').equals(productId).first())
      .toMatchObject({ localId: productId, remoteId: productId, entityType: 'product' })
    const restoredCart = await db.suspendedCarts.where('storeId').equals(storeId).first()
    expect(restoredCart?.lines[0].productId).toBe(productId)
  })

  it('يسمح بتهيئة محل محلي فارغ دون حذف تعريفه أو بياناته', async () => {
    await db.stores.add({
      id: storeId, storeId, name: 'محل محلي فارغ', activity: 'mixed',
      role: 'owner', preventNegativeStock: true, createdAt: '2026-12-08T08:00:00.000Z',
      updatedAt: '2026-12-08T08:00:00.000Z',
    })

    const result = await hydrateEmptyStoreFromSnapshot(minimalSnapshot(), { allowExistingEmptyStore: true })

    expect(result.counts).toMatchObject({ products: 1, customers: 1 })
    expect(await db.stores.get(storeId)).toMatchObject({ id: storeId, role: 'owner' })
    expect(await db.products.get(productId)).toMatchObject({ name: 'منتج مستعاد' })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 23 })
  })

  it('يرفض استبدال محل موجود ولا يغير بياناته', async () => {
    await db.stores.add({
      id: storeId, storeId, name: 'النسخة المحلية', activity: 'mixed',
      role: 'owner', preventNegativeStock: true,
      createdAt: '2026-12-08T08:00:00.000Z', updatedAt: '2026-12-08T08:00:00.000Z',
    })

    await expect(hydrateEmptyStoreFromSnapshot(minimalSnapshot()))
      .rejects.toThrow('لن نستبدل بياناته')
    expect((await db.stores.get(storeId))?.name).toBe('النسخة المحلية')
    expect(await db.products.count()).toBe(0)
  })

  it.each([
    ['saleLine', 'sale_id', 'فاتورة سطر البيع'],
    ['purchaseLine', 'purchase_id', 'فاتورة سطر الشراء'],
    ['saleReturnLine', 'sale_return_id', 'فاتورة سطر مرتجع البيع'],
    ['purchaseReturnLine', 'purchase_return_id', 'فاتورة سطر مرتجع الشراء'],
  ])('SYNC07 rejects an orphan %s before any local writes', async (entityType, parentField, label) => {
    const broken = minimalSnapshot()
    broken.rows.push(row(broken.rows.length + 1, entityType, {
      id: 'orphan-line-141', store_id: storeId, product_id: productId,
      [parentField]: 'missing-parent-141',
      created_at: '2026-12-08T09:04:00.000Z',
    }))
    broken.totalRows = broken.rows.length

    await expect(hydrateEmptyStoreFromSnapshot(broken)).rejects.toThrow(label)
    expect(await db.stores.count()).toBe(0)
    expect(await db.products.count()).toBe(0)
    expect(await db.sales.count()).toBe(0)
    expect(await db.purchases.count()).toBe(0)
    expect(await db.saleReturns.count()).toBe(0)
    expect(await db.purchaseReturns.count()).toBe(0)
    expect(await db.syncEntityMappings.count()).toBe(0)
    expect(await db.syncCursors.count()).toBe(0)
  })

  it('يرفض مرجع منتج مفقود قبل أي كتابة محلية', async () => {
    const broken = minimalSnapshot()
    broken.rows.push(row(4,'sale',{
      id:'40000000-0000-4000-8000-000000000141',store_id:storeId,
      date_key:'2026-12-08',subtotal:100,discount:0,total:100,
      cash_paid:100,credit_paid:0,status:'confirmed',idempotency_key:'sale-restore-141',
      created_at:'2026-12-08T09:03:00.000Z',updated_at:'2026-12-08T09:03:00.000Z',
    }))
    broken.rows.push(row(5,'saleLine',{
      id:'50000000-0000-4000-8000-000000000141',store_id:storeId,
      sale_id:'40000000-0000-4000-8000-000000000141',
      product_id:'20000000-0000-4000-8000-000000000199',
      product_name_snapshot:'منتج غير موجود',quantity:1,entered_quantity:1,
      entered_unit:'piece',unit_price:100,line_total:100,cost:0,cost_known:false,
      created_at:'2026-12-08T09:03:00.000Z',
    }))
    broken.totalRows = broken.rows.length

    await expect(hydrateEmptyStoreFromSnapshot(broken))
      .rejects.toThrow('مرجع مفقود: منتج فاتورة البيع')
    expect(await db.stores.count()).toBe(0)
    expect(await db.products.count()).toBe(0)
  })


  it('يتحقق من مراجع المتغير في حركات المخزون والجرد والتالف قبل الاستعادة', async () => {
    await hydrateEmptyStoreFromSnapshot(snapshotWithInventoryVariantReferences())

    expect(await db.productVariants.get(variantId)).toMatchObject({ productId, storeId })
    expect(await db.stockMovements.get('80000000-0000-4000-8000-000000000141'))
      .toMatchObject({ productId, variantId })
    expect(await db.stockCounts.get('81000000-0000-4000-8000-000000000141'))
      .toMatchObject({ productId, variantId })
    expect(await db.damages.get('82000000-0000-4000-8000-000000000141'))
      .toMatchObject({ productId, variantId })
    expect(await db.syncEntityMappings.where('entityType').equals('productVariant').count()).toBe(1)
    const restoredCart = await db.suspendedCarts.where('storeId').equals(storeId).first()
    expect(restoredCart?.lines[0]).toMatchObject({ productId, variantId })
  })

  it('يرفض سلة معلقة تشير إلى متغير محلي بلا سجل ربط', async () => {
    const broken = snapshotWithInventoryVariantReferences()
    const mappingIndex = broken.rows.findIndex((item) =>
      item.entity_type === 'syncEntityMapping' && item.row_data.entity_type === 'productVariant',
    )
    if (mappingIndex < 0) throw new Error('missing productVariant mapping fixture')
    broken.rows.splice(mappingIndex, 1)
    broken.totalRows = broken.rows.length

    await expect(hydrateEmptyStoreFromSnapshot(broken))
      .rejects.toThrow('مرجع مفقود: متغير المنتج المرتبط بالسجل')
    expect(await db.stores.count()).toBe(0)
    expect(await db.suspendedCarts.count()).toBe(0)
  })

  it.each(['stockMovement','stockCount','damage'] as const)(
    'يرفض مرجع متغير مفقود في سجل %s قبل أي كتابة',
    async (entityType) => {
      const broken = snapshotWithInventoryVariantReferences()
      const target = broken.rows.find((item) => item.entity_type === entityType)
      if (!target) throw new Error(`missing ${entityType} fixture`)
      target.row_data.variant_id = '21000000-0000-4000-8000-000000000199'

      await expect(hydrateEmptyStoreFromSnapshot(broken))
        .rejects.toThrow('مرجع مفقود: متغير المنتج المرتبط بالسجل')
      expect(await db.stores.count()).toBe(0)
      expect(await db.productVariants.count()).toBe(0)
      expect(await db.syncEntityMappings.count()).toBe(0)
    },
  )

  it('يرفض ربط متغير بمنتج غير المنتج المسجل في حركة المخزون', async () => {
    const broken = snapshotWithInventoryVariantReferences()
    broken.rows.push(row(10,'product',{
      id:otherProductId,store_id:storeId,name:'منتج آخر',quantity:1,unit:'piece',
      units_per_carton:1,stock_value:100,last_known_cost:100,retail_price:150,
      wholesale_price:130,reorder_level:0,archived:false,
      created_at:'2026-12-08T09:09:00.000Z',updated_at:'2026-12-08T09:09:00.000Z',
    }))
    const variant = broken.rows.find((item) => item.entity_type === 'productVariant')
    if (!variant) throw new Error('missing productVariant fixture')
    variant.row_data.product_id = otherProductId
    broken.totalRows = broken.rows.length

    await expect(hydrateEmptyStoreFromSnapshot(broken))
      .rejects.toThrow('مرجع مفقود: متغير المنتج المرتبط بالسجل')
    expect(await db.stores.count()).toBe(0)
    expect(await db.stockMovements.count()).toBe(0)
  })

  it('يرفض نوع سجل غير معروف بدلاً من استعادة نسخة ناقصة بصمت', async () => {
    const unsupported = minimalSnapshot()
    unsupported.rows.push(row(4,'unknownEntity',{
      id:'90000000-0000-4000-8000-000000000141',
      store_id:storeId,created_at:'2026-12-08T09:04:00.000Z',
    }))
    unsupported.totalRows = unsupported.rows.length

    await expect(hydrateEmptyStoreFromSnapshot(unsupported))
      .rejects.toThrow('نوع سجل غير مدعوم في الاستعادة')
    expect(await db.stores.count()).toBe(0)
  })

  it('يرفض الاستعادة إذا كان هناك حدث محلي ينتظر الرفع', async () => {
    await db.syncOutbox.add({
      id:'outbox-restore-141',storeId,eventType:'product.created',
      idempotencyKey:'restore-pending-141',payload:{},status:'pending',
      attempts:0,nextAttemptAt:'2026-12-08T10:00:00.000Z',
      createdAt:'2026-12-08T10:00:00.000Z',updatedAt:'2026-12-08T10:00:00.000Z',
    })

    await expect(hydrateEmptyStoreFromSnapshot(minimalSnapshot()))
      .rejects.toThrow('توجد عمليات محلية تنتظر المزامنة')
    expect(await db.stores.count()).toBe(0)
  })

  it('يستعيد صلاحية الكاشير من اللقطة على جهاز جديد ولا يحولها إلى مالك', async () => {
    const cashierSnapshot = minimalSnapshot()
    const storeRow = cashierSnapshot.rows.find((item) => item.entity_type === 'store')
    if (!storeRow) throw new Error('missing store fixture')
    storeRow.row_data.role = 'cashier'

    await hydrateEmptyStoreFromSnapshot(cashierSnapshot)

    expect(await db.stores.get(storeId)).toMatchObject({ role: 'cashier' })
  })

  it('يحافظ على صلاحية الكاشير المحلية حتى لو حملت اللقطة صلاحية مالك', async () => {
    await db.stores.add({
      id: storeId, storeId, name: 'محل الكاشير', activity: 'mixed',
      role: 'cashier', preventNegativeStock: true,
      createdAt: '2026-12-08T08:00:00.000Z', updatedAt: '2026-12-08T08:00:00.000Z',
    })

    await hydrateEmptyStoreFromSnapshot(minimalSnapshot(), { allowExistingEmptyStore: true })

    expect(await db.stores.get(storeId)).toMatchObject({ role: 'cashier', name: 'محل الاستعادة' })
  })

})


describe('استعادة سجلات الموظفين من اللقطة السحابية', () => {
  it('يستعيد الموظف واتفاق الأجر والعمل المعتمد واستحقاقه مع هويات المزامنة', async () => {
    const result = await hydrateEmptyStoreFromSnapshot(snapshotWithEmployeeLedger())

    expect(result.counts).toMatchObject({
      employees: 1, employeePayTerms: 1, employeeWorkEntries: 1, employeeLedgerEntries: 1,
    })
    expect(await db.employees.get('91000000-0000-4000-8000-000000000141'))
      .toMatchObject({ fullName: 'موظف مستعاد', status: 'active', storeId })
    expect(await db.employeePayTerms.get('92000000-0000-4000-8000-000000000141'))
      .toMatchObject({ employeeId: '91000000-0000-4000-8000-000000000141', amountYer: 30000 })
    expect(await db.employeeWorkEntries.get('93000000-0000-4000-8000-000000000141'))
      .toMatchObject({ status: 'approved', payTermId: '92000000-0000-4000-8000-000000000141' })
    expect(await db.employeeLedgerEntries.get('94000000-0000-4000-8000-000000000141'))
      .toMatchObject({ movementType: 'wage_accrual', payableDelta: 1154, workEntryId: '93000000-0000-4000-8000-000000000141' })
    for (const entityType of ['employee', 'employeePayTerm', 'employeeWorkEntry', 'employeeLedgerEntry']) {
      expect(await db.syncEntityMappings.where('entityType').equals(entityType as never).count()).toBe(1)
    }
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 23 })
  })

  it('يربط مؤشر عكس العمل بحركة دفتر الأجور لا بسجل عمل آخر', async () => {
    await hydrateEmptyStoreFromSnapshot(snapshotWithReversedEmployeeWork())

    expect(await db.employeeWorkEntries.get('93000000-0000-4000-8000-000000000141'))
      .toMatchObject({
        status: 'reversed',
        reversedByEntryId: '95000000-0000-4000-8000-000000000141',
      })
    expect(await db.employeeLedgerEntries.get('95000000-0000-4000-8000-000000000141'))
      .toMatchObject({
        movementType: 'reversal',
        reversalOfId: '94000000-0000-4000-8000-000000000141',
        relatedEntryId: '94000000-0000-4000-8000-000000000141',
      })
  })

  it('يرفض اتفاق أجر يشير إلى موظف غير موجود قبل أي كتابة محلية', async () => {
    const broken = snapshotWithEmployeeLedger()
    const term = broken.rows.find((item) => item.entity_type === 'employeePayTerm')
    if (!term) throw new Error('missing employee pay term fixture')
    term.row_data.employee_id = '91999999-0000-4000-8000-000000000141'

    await expect(hydrateEmptyStoreFromSnapshot(broken))
      .rejects.toThrow('موظف اتفاق الأجر')
    expect(await db.stores.count()).toBe(0)
    expect(await db.employees.count()).toBe(0)
    expect(await db.employeePayTerms.count()).toBe(0)
    expect(await db.syncCursors.count()).toBe(0)
  })

  it('يرفض استحقاقاً لا يطابق سجل العمل المرتبط به', async () => {
    const broken = snapshotWithEmployeeLedger()
    const accrual = broken.rows.find((item) => item.entity_type === 'employeeLedgerEntry')
    if (!accrual) throw new Error('missing employee ledger fixture')
    accrual.row_data.work_entry_id = '93999999-0000-4000-8000-000000000141'

    await expect(hydrateEmptyStoreFromSnapshot(broken))
      .rejects.toThrow('سجل العمل المرتبط بحركة الأجر')
    expect(await db.stores.count()).toBe(0)
    expect(await db.employeeLedgerEntries.count()).toBe(0)
  })
})


describe('identity-scoped cloud hydration', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
  })
  it('rejects a mismatch before persisting snapshot records', async () => {
    await expect(hydrateEmptyStoreFromSnapshot(minimalSnapshot(), {cacheAccess: {userId:'employee', role:'cashier'}})).rejects.toThrow('لا تتطابق صلاحية')
    expect(await db.stores.count()).toBe(0)
    expect(await db.products.count()).toBe(0)
  })
  it('stores the authenticated snapshot scope with the matching role', async () => {
    const cacheAccess = {userId:'owner-141', role:'owner'} as const
    await hydrateEmptyStoreFromSnapshot(minimalSnapshot(), {cacheAccess})
    expect(await db.stores.get(storeId)).toMatchObject({cacheAccess, role:'owner'})
  })
})


it('DB01: refuses unsafe party balances before any snapshot is installed',async()=>{
 await db.delete();await db.open()
 const value=minimalSnapshot()
 value.rows.find(r=>r.entity_type==='customer')!.row_data.balance=9007199254740992
 await expect(hydrateEmptyStoreFromSnapshot(value)).rejects.toThrow('رصيد العميل')
 expect(await db.stores.get(storeId)).toBeUndefined()
 expect(await db.syncCursors.get(storeId)).toBeUndefined()
})


it('DB01: retains purchase reference, expiry and lot allocation metadata in general restoration',async()=>{
 await db.delete();await db.open()
 const value=minimalSnapshot()
 const stamp='2026-12-08T09:03:00.000Z',p='purchase-ph',pl='purchase-line-ph',s='sale-ph',sl='sale-line-ph',supplier='supplier-ph'
 const base={store_id:storeId,created_at:stamp,updated_at:stamp}
 value.rows.push(
 row(6,'supplier',{...base,id:supplier,name:'مورد',balance:0}),
 row(7,'purchase',{...base,id:p,supplier_id:supplier,date_key:'2026-12-08',total:100,cash_paid:100,credit_paid:0,status:'confirmed',idempotency_key:'p',supplier_invoice_reference:'INV-٠٠١',supplier_invoice_reference_normalized:'inv-001'}),
 row(8,'purchaseLine',{...base,id:pl,purchase_id:p,product_id:productId,quantity:1,entered_quantity:1,entered_unit:'piece',unit_cost:100,line_total:100,expiry_date:'2028-12-31'}),
 row(9,'sale',{...base,id:s,date_key:'2026-12-08',subtotal:150,discount:0,total:150,cash_paid:150,credit_paid:0,status:'confirmed',idempotency_key:'s'}),
 row(10,'saleLine',{...base,id:sl,sale_id:s,product_id:productId,quantity:1,entered_quantity:1,entered_unit:'piece',unit_price:150,line_total:150,cost:100,cost_known:true,lot_allocations:[{purchase_id:p,purchase_line_id:pl,quantity:1}]}),
 )
 value.totalRows=value.rows.length
 await hydrateEmptyStoreFromSnapshot(value)
 expect(await db.purchases.get(p)).toMatchObject({supplierInvoiceReference:'INV-٠٠١',supplierInvoiceReferenceNormalized:'inv-001',lines:[{expiryDate:'2028-12-31'}]})
 expect(await db.sales.get(s)).toMatchObject({lines:[{lotAllocations:[{purchaseId:p,purchaseLineId:pl,quantity:1}]}]})
})

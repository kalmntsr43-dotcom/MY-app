import 'fake-indexeddb/auto'
import { saveProduct } from '../domain/products'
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

const remoteVariantId = '21000000-0000-4000-8000-000000000191'
const localVariantId = 'local-variant-191'
const otherLocalProductId = 'local-product-other-191'

async function seedVariant(options: { includeVariantMapping?: boolean; variantProductId?: string } = {}) {
  const variantProductId = options.variantProductId ?? localProductId
  await db.products.add({
    id: localProductId, storeId, name: 'منتج', quantity: 5, unit: 'piece',
    unitsPerCarton: 1, stockValue: 500, lastKnownCost: 100,
    retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
    createdAt: at, updatedAt: at,
  })
  if (variantProductId === otherLocalProductId) {
    await db.products.add({
      id: otherLocalProductId, storeId, name: 'منتج آخر', quantity: 3, unit: 'piece',
      unitsPerCarton: 1, stockValue: 300, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: at, updatedAt: at,
    })
  }
  await db.productVariants.add({
    id: localVariantId, storeId, productId: variantProductId,
    attributes: { color: 'أحمر' }, quantity: 2, stockValue: 200, unitCost: 100,
    retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
    createdAt: at, updatedAt: at,
  })
  await db.syncEntityMappings.add({
    id: 'mapping-product-variant-parent-191', storeId, entityType: 'product',
    localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
  })
  if (options.includeVariantMapping !== false) {
    await db.syncEntityMappings.add({
      id: 'mapping-product-variant-191', storeId, entityType: 'productVariant',
      localId: localVariantId, remoteId: remoteVariantId, createdAt: at, updatedAt: at,
    })
  }
}

async function assertInventoryVariantMapping(
  entityType: 'stockMovement' | 'stockCount' | 'damage',
  tableName: 'stockMovements' | 'stockCounts' | 'damages',
  rowData: Record<string, unknown>,
) {
  const recordId = `record-${entityType}-191`
  await applyStoreChangeTransaction(storeId, tx(1, entityType, recordId, {
    id: recordId, store_id: storeId, product_id: remoteProductId,
    variant_id: remoteVariantId, created_at: at, updated_at: at, ...rowData,
  }))
  const record = await db[tableName].get(recordId)
  expect(record).toMatchObject({ productId: localProductId, variantId: localVariantId })
}

const employeeRemoteId = '91000000-0000-4000-8000-000000000191'
const employeePayTermRemoteId = '92000000-0000-4000-8000-000000000191'
const employeeWorkRemoteId = '93000000-0000-4000-8000-000000000191'
const employeeLedgerRemoteId = '94000000-0000-4000-8000-000000000191'

function employeeSyncTransaction(): StoreChangeTransaction {
  return {
    revision: 1, transactionId: 191, committedAt: at,
    changes: [
      {
        sequenceNo: 1, entityType: 'employeeLedgerEntry', entityId: employeeLedgerRemoteId,
        operation: 'upsert',
        rowData: {
          id: employeeLedgerRemoteId, store_id: storeId, employee_id: employeeRemoteId,
          movement_type: 'wage_accrual', amount_yer: 1154, payable_delta: 1154,
          advance_balance_delta: 0, date_key: '2026-12-08',
          period_start: '2026-12-08', period_end: '2026-12-08',
          work_entry_id: employeeWorkRemoteId, related_entry_id: null, reversal_of_id: null,
          description: 'استحقاق عمل معتمد', reason: null,
          idempotency_key: 'employee-ledger-key-191', created_at: at, updated_at: at,
        },
      },
      {
        sequenceNo: 2, entityType: 'employeeWorkEntry', entityId: employeeWorkRemoteId,
        operation: 'upsert',
        rowData: {
          id: employeeWorkRemoteId, store_id: storeId, employee_id: employeeRemoteId,
          pay_term_id: employeePayTermRemoteId, work_date: '2026-12-08',
          work_unit: 'day', quantity: 1, status: 'approved',
          approved_by: 'owner-191', approved_at: at,
          idempotency_key: 'employee-work-key-191', created_at: at, updated_at: at,
        },
      },
      {
        sequenceNo: 3, entityType: 'employeePayTerm', entityId: employeePayTermRemoteId,
        operation: 'upsert',
        rowData: {
          id: employeePayTermRemoteId, store_id: storeId, employee_id: employeeRemoteId,
          frequency: 'monthly', amount_yer: 30000, work_unit: 'day',
          standard_units_per_period: 26, effective_from: '2026-01-01',
          effective_to: null, created_at: at, updated_at: at,
        },
      },
      {
        sequenceNo: 4, entityType: 'employee', entityId: employeeRemoteId,
        operation: 'upsert',
        rowData: {
          id: employeeRemoteId, store_id: storeId, full_name: 'موظف مزامن',
          status: 'active', created_at: at, updated_at: at,
        },
      },
    ],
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

describe('حالة ربط المحل السحابي', () => {
  it('preserves linked status when a remote store row is applied', async () => {
    await applyStoreChangeTransaction(storeId, tx(1, 'store', storeId, {
      id: storeId, name: 'محل سحابي', activity: 'mixed', role: 'owner',
      owner_user_id: 'owner-191', prevent_negative_stock: true,
      onboarding_completed: true, created_at: at, updated_at: at,
    }))
    expect(await db.stores.get(storeId)).toMatchObject({ syncStatus: 'linked', role: 'owner' })
  })
})

describe('مزامنة سجلات الموظفين عبر سجل التغييرات', () => {
  it('يطبق الموظف واتفاق الأجر والعمل والاستحقاق حتى عندما تصل المراجع بترتيب عكسي', async () => {
    await applyStoreChangeTransaction(storeId, employeeSyncTransaction())

    expect(await db.employees.get(employeeRemoteId))
      .toMatchObject({ fullName: 'موظف مزامن', status: 'active', storeId })
    expect(await db.employeePayTerms.get(employeePayTermRemoteId))
      .toMatchObject({ employeeId: employeeRemoteId, amountYer: 30000 })
    expect(await db.employeeWorkEntries.get(employeeWorkRemoteId))
      .toMatchObject({ employeeId: employeeRemoteId, payTermId: employeePayTermRemoteId, status: 'approved' })
    expect(await db.employeeLedgerEntries.get(employeeLedgerRemoteId))
      .toMatchObject({ employeeId: employeeRemoteId, workEntryId: employeeWorkRemoteId, payableDelta: 1154 })
    for (const [entityType, remoteId] of [
      ['employee', employeeRemoteId],
      ['employeePayTerm', employeePayTermRemoteId],
      ['employeeWorkEntry', employeeWorkRemoteId],
      ['employeeLedgerEntry', employeeLedgerRemoteId],
    ] as const) {
      expect(await db.syncEntityMappings.where('[storeId+entityType+remoteId]')
        .equals([storeId, entityType, remoteId]).count()).toBe(1)
    }
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يربط reversed_by_ledger_entry_id إلى المعرّف المحلي لحركة العكس', async () => {
    await applyStoreChangeTransaction(storeId, employeeSyncTransaction())
    const reversalId = '95000000-0000-4000-8000-000000000191'
    const originalId = employeeLedgerRemoteId
    const reversal: StoreChangeTransaction = {
      revision: 2, transactionId: 192, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'employeeLedgerEntry', entityId: reversalId,
          operation: 'upsert',
          rowData: {
            id: reversalId, store_id: storeId, employee_id: employeeRemoteId,
            movement_type: 'reversal', amount_yer: 1154,
            payable_delta: -1154, advance_balance_delta: 0,
            date_key: '2026-12-08', related_entry_id: originalId,
            reversal_of_id: originalId, description: 'عكس حركة سابقة',
            reason: 'تصحيح', idempotency_key: 'employee-reversal-key-191',
            created_at: at, updated_at: at,
          },
        },
        {
          sequenceNo: 2, entityType: 'employeeWorkEntry', entityId: employeeWorkRemoteId,
          operation: 'upsert',
          rowData: {
            id: employeeWorkRemoteId, store_id: storeId, employee_id: employeeRemoteId,
            pay_term_id: employeePayTermRemoteId, work_date: '2026-12-08',
            work_unit: 'day', quantity: 1, status: 'reversed',
            reversed_by_ledger_entry_id: reversalId,
            approved_by: 'owner-191', approved_at: at,
            idempotency_key: 'employee-work-key-191', created_at: at, updated_at: at,
          },
        },
      ],
    }

    await applyStoreChangeTransaction(storeId, reversal)

    expect(await db.employeeWorkEntries.get(employeeWorkRemoteId))
      .toMatchObject({ status: 'reversed', reversedByEntryId: reversalId })
    expect(await db.employeeLedgerEntries.get(reversalId))
      .toMatchObject({ movementType: 'reversal', reversalOfId: originalId, relatedEntryId: originalId })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 2 })
  })

  it('يرفض استحقاقاً يشير إلى سجل عمل غير معروف دون تحريك مؤشر المزامنة', async () => {
    const broken = employeeSyncTransaction()
    broken.changes[0].rowData.work_entry_id = '93999999-0000-4000-8000-000000000191'

    await expect(applyStoreChangeTransaction(storeId, broken))
      .rejects.toThrow('تعذر ربط سجل العمل المرتبط')
    expect(await db.employees.count()).toBe(0)
    expect(await db.employeeLedgerEntries.count()).toBe(0)
    expect(await db.syncEntityMappings.count()).toBe(0)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('يرفض عملاً مرتبطاً باتفاق أجر يخص موظفاً آخر', async () => {
    const broken = employeeSyncTransaction()
    const otherEmployeeId = '91999999-0000-4000-8000-000000000191'
    broken.changes.find((change) => change.entityType === 'employeeWorkEntry')!.rowData.employee_id =
      otherEmployeeId
    broken.changes.push({
      sequenceNo: 5, entityType: 'employee', entityId: otherEmployeeId,
      operation: 'upsert',
      rowData: {
        id: otherEmployeeId, store_id: storeId, full_name: 'موظف آخر',
        status: 'active', created_at: at, updated_at: at,
      },
    })

    await expect(applyStoreChangeTransaction(storeId, broken))
      .rejects.toThrow('موظف واتفاق سجل العمل')
    expect(await db.employeeWorkEntries.count()).toBe(0)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })
})

describe('تطبيق سجل التغييرات على قاعدة الجهاز', () => {
  it('keeps a downloaded product editable when optional cloud prices are null', async () => {
    await applyStoreChangeTransaction(storeId, tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'منتج', quantity: 0, unit: 'piece',
      units_per_carton: 1, stock_value: 0, last_known_cost: 100,
      retail_price: 150, wholesale_price: 130, retail_price_half_kg: null,
      retail_price_quarter_kg: 0, barcode: null, reorder_level: 0, archived: false,
      created_at: at, updated_at: at,
    }))
    const product = await db.products.get(remoteProductId)
    expect(product?.retailPriceHalfKg).toBeUndefined()
    expect(product?.retailPriceQuarterKg).toBe(0)
    expect(product?.barcode).toBeUndefined()
    if (!product) throw new Error('missing downloaded product')
    await expect(saveProduct(storeId, { ...product, retailPrice: 175 }, product.id))
      .resolves.toMatchObject({ retailPrice: 175, retailPriceQuarterKg: 0 })
  })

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
    await db.productVariants.add({
      id: localVariantId, storeId, productId: localProductId,
      attributes: { color: 'أحمر' }, quantity: 2, stockValue: 200, unitCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: at, updatedAt: at,
    })
    await db.syncEntityMappings.add({
      id: 'mapping-variant-line-191', storeId, entityType: 'productVariant',
      localId: localVariantId, remoteId: remoteVariantId, createdAt: at, updatedAt: at,
    })
    const transaction: StoreChangeTransaction = {
      revision: 1, transactionId: 101, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'saleLine', entityId: saleLineId,
          operation: 'upsert',
          rowData: {
            id: saleLineId, store_id: storeId, sale_id: saleId,
            product_id: remoteProductId, variant_id: remoteVariantId,
            quantity: 2, entered_quantity: 2,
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
        lineId: saleLineId, productId: localProductId, variantId: localVariantId, quantity: 2,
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

  it('يحل مرجع متغير جديد قبل التطبيق حتى لو وصل حدث المخزون أولاً', async () => {
    await db.products.add({
      id: localProductId, storeId, name: 'منتج', quantity: 5, unit: 'piece',
      unitsPerCarton: 1, stockValue: 500, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: at, updatedAt: at,
    })
    await db.syncEntityMappings.add({
      id: 'mapping-new-variant-product-191', storeId, entityType: 'product',
      localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
    })
    const movementId = 'record-new-variant-movement-191'
    const transaction: StoreChangeTransaction = {
      revision: 1, transactionId: 101, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'stockMovement', entityId: movementId, operation: 'upsert',
          rowData: {
            id: movementId, store_id: storeId, product_id: remoteProductId,
            variant_id: remoteVariantId, movement_type: 'adjustment',
            reference_id: remoteProductId, quantity_change: -1, cost_impact: 100,
            created_at: at, updated_at: at,
          },
        },
        {
          sequenceNo: 2, entityType: 'productVariant', entityId: remoteVariantId, operation: 'upsert',
          rowData: {
            id: remoteVariantId, store_id: storeId, product_id: remoteProductId,
            attributes: { color: 'أحمر' }, quantity: 2, stock_value: 200,
            unit_cost: 100, retail_price: 150, wholesale_price: 130,
            reorder_level: 0, archived: false, created_at: at, updated_at: at,
          },
        },
      ],
    }

    await applyStoreChangeTransaction(storeId, transaction)

    expect(await db.productVariants.get(remoteVariantId)).toMatchObject({ productId: localProductId })
    expect(await db.stockMovements.get(movementId)).toMatchObject({
      productId: localProductId, variantId: remoteVariantId,
    })
    expect(await db.syncEntityMappings.where('entityType').equals('productVariant').count()).toBe(1)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يحوّل متغير حركة المخزون إلى المعرّف المحلي', async () => {
    await seedVariant()
    await assertInventoryVariantMapping('stockMovement', 'stockMovements', {
      movement_type: 'adjustment', reference_id: remoteProductId,
      quantity_change: -1, cost_impact: 100,
    })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يحوّل متغير سجل الجرد إلى المعرّف المحلي', async () => {
    await seedVariant()
    await assertInventoryVariantMapping('stockCount', 'stockCounts', {
      date_key: '2026-12-08', system_quantity: 5, counted_quantity: 4,
      difference: -1, idempotency_key: 'stock-count-variant-191',
    })
  })

  it('يحوّل متغير سجل التلف إلى المعرّف المحلي', async () => {
    await seedVariant()
    await assertInventoryVariantMapping('damage', 'damages', {
      quantity: 1, cost_impact: 100, reason: 'تالف',
      idempotency_key: 'damage-variant-191',
    })
  })

  it('يحوّل متغير سطر السلة المعلقة إلى المعرّف المحلي', async () => {
    await seedVariant()
    const cartId = '70000000-0000-4000-8000-000000000198'
    await applyStoreChangeTransaction(storeId, tx(1, 'suspendedCart', cartId, {
      id: cartId, store_id: storeId, name: 'سلة بمتغير',
      lines: [{ product_id: remoteProductId, variant_id: remoteVariantId, quantity: 1, unit: 'piece', unit_price: 150 }],
      discount: 0, suspended_at: at, created_at: at, updated_at: at,
    }))

    expect(await db.suspendedCarts.get(cartId)).toMatchObject({
      lines: [{ productId: localProductId, variantId: localVariantId }],
    })
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

  it('يرفض متغير سطر السلة المعلقة بلا ربط محلي ولا يحرك المؤشر', async () => {
    await seedVariant({ includeVariantMapping: false })
    const cartId = '70000000-0000-4000-8000-000000000197'
    await expect(applyStoreChangeTransaction(storeId, tx(1, 'suspendedCart', cartId, {
      id: cartId, store_id: storeId, name: 'سلة بمتغير غير مربوط',
      lines: [{ product_id: remoteProductId, variant_id: remoteVariantId, quantity: 1, unit: 'piece', unit_price: 150 }],
      discount: 0, suspended_at: at, created_at: at, updated_at: at,
    }))).rejects.toThrow('تعذر ربط متغير المنتج المرتبط')
    expect(await db.suspendedCarts.count()).toBe(0)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('يرفض متغير سطر الفاتورة بلا ربط محلي قبل حفظ الفاتورة', async () => {
    await seedVariant({ includeVariantMapping: false })
    const saleId = '40000000-0000-4000-8000-000000000199'
    const lineId = '50000000-0000-4000-8000-000000000199'
    const transaction: StoreChangeTransaction = {
      revision: 1, transactionId: 101, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'saleLine', entityId: lineId, operation: 'upsert',
          rowData: {
            id: lineId, store_id: storeId, sale_id: saleId,
            product_id: remoteProductId, variant_id: remoteVariantId,
            quantity: 1, entered_quantity: 1, entered_unit: 'piece',
            unit_price: 150, line_total: 150, cost: 100, cost_known: true,
            created_at: at,
          },
        },
        {
          sequenceNo: 2, entityType: 'sale', entityId: saleId, operation: 'upsert',
          rowData: {
            id: saleId, store_id: storeId, date_key: '2026-12-08',
            subtotal: 150, discount: 0, total: 150, cash_paid: 150,
            credit_paid: 0, status: 'confirmed', idempotency_key: 'sale-variant-199',
            created_at: at, updated_at: at,
          },
        },
      ],
    }

    await expect(applyStoreChangeTransaction(storeId, transaction))
      .rejects.toThrow('تعذر ربط متغير المنتج المرتبط')
    expect(await db.sales.count()).toBe(0)
    expect(await db.syncEntityMappings.where('entityType').equals('saleLine').count()).toBe(0)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('يرفض مرجع متغير بلا ربط محلي ولا يحرك المؤشر', async () => {
    await seedVariant({ includeVariantMapping: false })
    await expect(applyStoreChangeTransaction(storeId, tx(1, 'damage', 'damage-missing-map-191', {
      id: 'damage-missing-map-191', store_id: storeId, product_id: remoteProductId,
      variant_id: remoteVariantId, quantity: 1, created_at: at, updated_at: at,
    }))).rejects.toThrow('تعذر ربط متغير المنتج المرتبط')
    expect(await db.damages.count()).toBe(0)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('يرفض متغيراً مرتبطاً بمنتج مختلف ولا يكتب السجل', async () => {
    await seedVariant({ variantProductId: otherLocalProductId })
    await expect(applyStoreChangeTransaction(storeId, tx(1, 'stockCount', 'stock-count-wrong-parent-191', {
      id: 'stock-count-wrong-parent-191', store_id: storeId, product_id: remoteProductId,
      variant_id: remoteVariantId, counted_quantity: 1, created_at: at, updated_at: at,
    }))).rejects.toThrow('لا يتبع المنتج المرتبط')
    expect(await db.stockCounts.count()).toBe(0)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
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

  it('rolls back every row and the cursor when a later change in the same revision is rejected', async () => {
    await db.products.add({
      id: localProductId, storeId, name: 'قبل الدفعة', quantity: 4, unit: 'piece',
      unitsPerCarton: 1, stockValue: 400, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: at, updatedAt: at,
    })
    const remoteSaleId = '40000000-0000-4000-8000-000000000291'
    await db.syncEntityMappings.bulkAdd([
      {
        id: 'mapping-atomic-revision-191', storeId, entityType: 'product',
        localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
      },
      {
        id: 'mapping-atomic-sale-291', storeId, entityType: 'sale',
        localId: 'local-sale-missing-parent-291', remoteId: remoteSaleId,
        createdAt: at, updatedAt: at,
      },
    ])
    const revision: StoreChangeTransaction = {
      revision: 1, transactionId: 291, committedAt: at,
      changes: [
        {
          sequenceNo: 1, entityType: 'product', entityId: remoteProductId,
          operation: 'upsert',
          rowData: {
            id: remoteProductId, store_id: storeId, name: 'تحديث مؤقت',
            quantity: 9, unit: 'piece', units_per_carton: 1, stock_value: 900,
            last_known_cost: 100, retail_price: 170, wholesale_price: 140,
            reorder_level: 0, archived: false, created_at: at, updated_at: at,
          },
        },
        {
          sequenceNo: 2, entityType: 'saleLine', entityId: '50000000-0000-4000-8000-000000000291',
          operation: 'upsert',
          rowData: {
            id: '50000000-0000-4000-8000-000000000291', store_id: storeId,
            sale_id: remoteSaleId, product_id: remoteProductId,
            variant_id: null, quantity: 1, entered_quantity: 1,
            entered_unit: 'piece', unit_price: 150, line_total: 150,
            cost: 100, cost_known: true, created_at: at,
          },
        },
      ],
    }

    await expect(applyStoreChangeTransaction(storeId, revision))
      .rejects.toThrow('تعذر تطبيق سطر فاتورة دون وجود الفاتورة')

    expect(await db.products.get(localProductId)).toMatchObject({
      name: 'قبل الدفعة', quantity: 4, stockValue: 400,
    })
    expect(await db.products.count()).toBe(1)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 0 })
  })

  it('treats an already-applied feed revision as a no-op after restart/replay', async () => {
    await db.products.add({
      id: localProductId, storeId, name: 'النسخة المعتمدة', quantity: 6, unit: 'piece',
      unitsPerCarton: 1, stockValue: 600, lastKnownCost: 100,
      retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
      createdAt: at, updatedAt: at,
    })
    await db.syncEntityMappings.add({
      id: 'mapping-replay-revision-191', storeId, entityType: 'product',
      localId: localProductId, remoteId: remoteProductId, createdAt: at, updatedAt: at,
    })
    const revision = tx(1, 'product', remoteProductId, {
      id: remoteProductId, store_id: storeId, name: 'النسخة المعتمدة',
      quantity: 6, unit: 'piece', units_per_carton: 1, stock_value: 600,
      last_known_cost: 100, retail_price: 150, wholesale_price: 130,
      reorder_level: 0, archived: false, created_at: at, updated_at: at,
    })

    expect(await applyStoreChangeTransaction(storeId, revision)).toBe('applied')
    expect(await applyStoreChangeTransaction(storeId, revision)).toBe('already_applied')
    expect(await db.products.count()).toBe(1)
    expect(await db.syncEntityMappings.where('[storeId+entityType+localId]')
      .equals([storeId, 'product', localProductId]).count()).toBe(1)
    expect(await db.syncCursors.get(storeId)).toMatchObject({ revision: 1 })
  })

})


it('DB01: unsafe cloud balance must not advance the feed cursor',async()=>{
 const id='unsafe-customer'
 await expect(applyStoreChangeTransaction(storeId,tx(1,'customer',id,{id,store_id:storeId,name:'عميل',balance:9007199254740992,credit_limit:0,created_at:at,updated_at:at}))).rejects.toThrow('الدقة الحسابية')
 expect(await db.customers.get(id)).toBeUndefined()
 expect(await db.syncCursors.get(storeId)).toMatchObject({revision:0})
})

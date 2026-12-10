import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { createBackup, importBackup, validateBackup } from './backup'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('النسخ الاحتياطي', () => {
  it('يرفض استيراد نسخة فارغة من المحلات حتى لا تمسح بيانات الجهاز', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 'keep-store', storeId: 'keep-store', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل محفوظ', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createBackup()
    const emptyStores = {
      ...backup,
      tables: { ...backup.tables, stores: [] },
    }
    expect(validateBackup(emptyStores).valid).toBe(false)
    await expect(importBackup(emptyStores as typeof backup)).rejects.toThrow('لا تحتوي على أي محل')
    expect(await db.stores.get('keep-store')).toBeDefined()
  })

  it('يرفض السجلات المشوهة قبل مسح البيانات الحالية', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 'keep-store', storeId: 'keep-store', createdAt: timestamp, updatedAt: timestamp,
      name: 'بيانات قائمة', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createBackup()
    const malformed = {
      ...backup,
      tables: {
        ...backup.tables,
        stores: [{ id: '', storeId: 'store-2' }],
      },
    }
    expect(validateBackup(malformed).valid).toBe(false)
    await expect(importBackup(malformed as typeof backup)).rejects.toThrow()
    expect(await db.stores.count()).toBe(1)
    expect(await db.stores.get('keep-store')).toBeDefined()
  })

  it('يرفض النسخ التي تحتوي مراجع بين الجداول غير موجودة أو من محل آخر', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createBackup()
    const invalid = {
      ...backup,
      tables: {
        ...backup.tables,
        sales: [{
          id: 'sale-bad', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
          dateKey: '2026-12-07', lines: [{ productId: 'missing-product' }],
          subtotal: 100, discount: 0, total: 100, cashPaid: 100, creditPaid: 0,
          status: 'confirmed', idempotencyKey: 'bad',
        }],
      },
    }
    expect(validateBackup(invalid).valid).toBe(false)
    expect(await db.stores.count()).toBe(1)
  })

  it('يصدر وينفذ النسخة ويرفض ملفات التطبيق الأخرى', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1',
      storeId: 's1',
      createdAt: timestamp,
      updatedAt: timestamp,
      name: 'محل',
      activity: 'grocery',
      role: 'owner',
      preventNegativeStock: true,
      onboardingCompleted: true,
    })
    await db.customers.put({
      id: 'customer-1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'عميل النسخة', creditLimit: 1000, balance: 100,
    })
    await db.sales.put({
      id: 'sale-1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      dateKey: '2026-12-07', lines: [], subtotal: 100, discount: 0, total: 100,
      cashPaid: 0, creditPaid: 100, status: 'confirmed', idempotencyKey: 'backup-sale',
    })
    await db.debts.put({
      id: 'debt-1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      partyType: 'customer', partyId: 'customer-1', referenceId: 'sale-1',
      originalAmount: 100, remainingAmount: 100, dateKey: '2026-12-07', settled: false,
    })
    await db.payments.put({
      id: 'payment-1',
      storeId: 's1',
      createdAt: timestamp,
      updatedAt: timestamp,
      dateKey: '2026-12-07',
      partyType: 'customer',
      partyId: 'customer-1',
      amount: 100,
      idempotencyKey: 'payment-backup-1',
    })
    await db.paymentAllocations.put({
      id: 'allocation-1',
      storeId: 's1',
      createdAt: timestamp,
      updatedAt: timestamp,
      paymentId: 'payment-1',
      debtId: 'debt-1',
      allocationOrder: 0,
      amount: 100,
    })
    const backup = await createBackup()
    expect(validateBackup(backup).valid).toBe(true)
    const invalidAllocation = {
      ...backup,
      tables: {
        ...backup.tables,
        paymentAllocations: [{
          ...(backup.tables.paymentAllocations[0] as Record<string, unknown>),
          amount: 99,
        }],
      },
    }
    expect(validateBackup(invalidAllocation).valid).toBe(false)
    expect(backup.tables.payments).toHaveLength(1)
    expect(backup.tables.paymentAllocations).toHaveLength(1)
    expect(validateBackup({ app: 'other', schemaVersion: 1, tables: {} }).valid).toBe(false)

    await db.stores.clear()
    const count = await importBackup(backup)
    expect(count).toBeGreaterThan(0)
    expect(await db.stores.count()).toBe(1)
    expect(await db.payments.count()).toBe(1)
    expect(await db.paymentAllocations.count()).toBe(1)
  })

  it('يرفض أي سجل تابع لمحل غير موجود حتى لو لم يكن له مرجع مباشر', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل أول', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createBackup()
    const invalid = {
      ...backup,
      tables: {
        ...backup.tables,
        expenses: [{
          id: 'expense-orphan-store', storeId: 's2', createdAt: timestamp, updatedAt: timestamp,
          dateKey: '2026-12-07', amount: 100, category: 'كهرباء',
        }],
      },
    }
    expect(validateBackup(invalid).valid).toBe(false)
  })

  it('يرفض حركات الصندوق وسجلات العمليات ذات المراجع المفقودة', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createBackup()
    const invalidCash = {
      ...backup,
      tables: {
        ...backup.tables,
        cashMovements: [{
          id: 'cash-movement-orphan', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
          dateKey: '2026-12-07', type: 'sale', amount: 100, direction: 'in',
          referenceId: 'missing-sale', description: 'بيع',
        }],
      },
    }
    expect(validateBackup(invalidCash).valid).toBe(false)

    const invalidOperation = {
      ...backup,
      tables: {
        ...backup.tables,
        operations: [{
          id: 'operation-orphan', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
          dateKey: '2026-12-07', operation: 'sale', idempotencyKey: 'orphan-sale',
          referenceId: 'missing-sale',
        }],
      },
    }
    expect(validateBackup(invalidOperation).valid).toBe(false)
  })

  it('يرفض حركات المخزون وسجلات التدقيق ذات المراجع المفقودة', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createBackup()
    const invalidStock = {
      ...backup,
      tables: {
        ...backup.tables,
        stockMovements: [{
          id: 'stock-movement-orphan', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
          dateKey: '2026-12-07', productId: 'missing-product', type: 'sale',
          quantityChange: -1, costImpact: -50, referenceId: 'missing-sale',
        }],
      },
    }
    expect(validateBackup(invalidStock).valid).toBe(false)

    const invalidAudit = {
      ...backup,
      tables: {
        ...backup.tables,
        audits: [{
          id: 'audit-orphan', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
          dateKey: '2026-12-07', action: 'sale_cancel', referenceId: 'missing-sale',
          details: 'اختبار', idempotencyKey: 'audit-orphan',
        }],
      },
    }
    expect(validateBackup(invalidAudit).valid).toBe(false)
  })

  it('يحفظ ويستعيد ملفات الموظفين واتفاقات الأجر والدوام ودفتر الحركات', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 'employee-store', storeId: 'employee-store', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل الموظفين', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await db.employees.put({
      id: 'employee-1', storeId: 'employee-store', createdAt: timestamp, updatedAt: timestamp,
      fullName: 'موظف النسخة', status: 'active',
    })
    await db.employeePayTerms.put({
      id: 'term-1', storeId: 'employee-store', employeeId: 'employee-1',
      createdAt: timestamp, updatedAt: timestamp, frequency: 'daily', amountYer: 5000,
      workUnit: 'day', standardUnitsPerPeriod: 1, effectiveFrom: '2026-12-01',
    })
    await db.employeeWorkEntries.put({
      id: 'work-1', storeId: 'employee-store', employeeId: 'employee-1', payTermId: 'term-1',
      createdAt: timestamp, updatedAt: timestamp, workDate: '2026-12-10',
      workUnit: 'day', quantity: 1, status: 'approved', idempotencyKey: 'work-key-001',
    })
    await db.employeeLedgerEntries.put({
      id: 'ledger-1', storeId: 'employee-store', employeeId: 'employee-1',
      createdAt: timestamp, updatedAt: timestamp, movementType: 'wage_accrual',
      amountYer: 5000, payableDelta: 5000, advanceBalanceDelta: 0,
      dateKey: '2026-12-10', periodStart: '2026-12-10', periodEnd: '2026-12-10',
      workEntryId: 'work-1', description: 'استحقاق يوم عمل', idempotencyKey: 'work-key-001',
    })

    const backup = await createBackup()
    expect(backup.schemaVersion).toBe(3)
    expect(backup.tables.employees).toHaveLength(1)
    expect(backup.tables.employeePayTerms).toHaveLength(1)
    expect(backup.tables.employeeWorkEntries).toHaveLength(1)
    expect(backup.tables.employeeLedgerEntries).toHaveLength(1)
    expect(validateBackup(backup).valid).toBe(true)

    await db.employees.clear()
    await db.employeePayTerms.clear()
    await db.employeeWorkEntries.clear()
    await db.employeeLedgerEntries.clear()
    await importBackup(backup)

    expect(await db.employees.get('employee-1')).toBeDefined()
    expect(await db.employeePayTerms.get('term-1')).toBeDefined()
    expect(await db.employeeWorkEntries.get('work-1')).toBeDefined()
    expect(await db.employeeLedgerEntries.get('ledger-1')).toBeDefined()
  })

  it('يرفض نسخة موظفين تربط سجل الدوام بموظف من محل آخر', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل أول', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const backup = await createBackup()
    const invalid = {
      ...backup,
      tables: {
        ...backup.tables,
        employees: [{ id: 'employee-other', storeId: 's2', createdAt: timestamp, updatedAt: timestamp, fullName: 'موظف', status: 'active' }],
        employeePayTerms: [{ id: 'term-foreign', storeId: 's1', employeeId: 'employee-other', createdAt: timestamp, updatedAt: timestamp, frequency: 'daily', amountYer: 1000, workUnit: 'day', standardUnitsPerPeriod: 1, effectiveFrom: '2026-12-01' }],
      },
    }
    expect(validateBackup(invalid).valid).toBe(false)
  })

  it('يقبل نسخة الإصدار الثاني القديمة مع قوائم موظفين فارغة', async () => {
    const timestamp = new Date().toISOString()
    await db.stores.put({
      id: 's1', storeId: 's1', createdAt: timestamp, updatedAt: timestamp,
      name: 'محل قديم', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    const current = await createBackup()
    const legacyTables = { ...current.tables } as Record<string, unknown[]>
    delete legacyTables.employees
    delete legacyTables.employeePayTerms
    delete legacyTables.employeeWorkEntries
    delete legacyTables.employeeLedgerEntries
    const legacy = { ...current, schemaVersion: 2, tables: legacyTables }
    const validation = validateBackup(legacy)
    expect(validation.valid).toBe(true)
    expect(validation.payload?.schemaVersion).toBe(3)
    expect(validation.payload?.tables.employees).toEqual([])
  })


})

import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import {
  createPortableBackup,
  verifyPortableBackupIntegrity,
  importPortableBackup,
  parsePortableBackupText,
  PORTABLE_BACKUP_TABLES,
  validatePortableBackup,
} from './portableBackup'

const timestamp = '2026-12-10T10:00:00.000Z'
const store = {
  id: 'store-portable-1', storeId: 'store-portable-1', name: 'محل النقل',
  activity: 'grocery', role: 'owner', preventNegativeStock: true,
  createdAt: timestamp, updatedAt: timestamp,
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('نسخة النقل المحمولة الكاملة', () => {
  it('تغطي جميع جداول Dexie بما فيها متغيرات المنتجات والموظفون والمزامنة', async () => {
    await db.stores.put(store as never)
    await db.products.put({
      id: 'product-1', storeId: store.id, name: 'منتج أساسي',
      createdAt: timestamp, updatedAt: timestamp,
    } as never)
    await db.productVariants.put({
      id: 'variant-1', storeId: store.id, productId: 'product-1',
      name: 'عبوة', sku: 'SKU-1', createdAt: timestamp, updatedAt: timestamp,
    } as never)
    await db.employees.put({
      id: 'employee-1', storeId: store.id, fullName: 'موظف', status: 'active',
      createdAt: timestamp, updatedAt: timestamp,
    } as never)
    await db.syncOutbox.put({
      id: 'outbox-1', storeId: store.id, eventType: 'product.created',
      idempotencyKey: 'portable-idem-1', payload: { product: { id: 'product-1' } },
      status: 'pending', attempts: 0, nextAttemptAt: timestamp,
      createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncEntityMappings.put({
      id: 'mapping-1', storeId: store.id, entityType: 'product',
      localId: 'product-1', remoteId: 'remote-product-1',
      createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncCursors.put({ storeId: store.id, revision: 17, updatedAt: timestamp })

    const backup = await createPortableBackup()
    expect(PORTABLE_BACKUP_TABLES).toHaveLength(29)
    expect(validatePortableBackup(backup).valid).toBe(true)
    expect(backup.tables.productVariants).toHaveLength(1)
    expect(backup.tables.employees).toHaveLength(1)
    expect(backup.tables.syncOutbox).toHaveLength(1)
    expect(backup.tables.syncEntityMappings).toHaveLength(1)
    expect(backup.tables.syncCursors).toHaveLength(1)
    expect(backup.tables.syncOutbox[0]).toMatchObject({ idempotencyKey: 'portable-idem-1', status: 'pending' })
  })

  it('يستعيد كل الجداول وعمليات Outbox ومؤشر المزامنة إلى قاعدة فارغة', async () => {
    await db.stores.put(store as never)
    await db.syncOutbox.put({
      id: 'outbox-restore', storeId: store.id, eventType: 'sale.created',
      idempotencyKey: 'sale-idem-preserved', payload: { sale: { id: 'sale-1' } },
      status: 'pending', attempts: 2, nextAttemptAt: timestamp,
      createdAt: timestamp, updatedAt: timestamp,
    })
    await db.syncCursors.put({ storeId: store.id, revision: 31, updatedAt: timestamp })
    const backup = await createPortableBackup()
    await db.close()
    await db.delete()
    await db.open()

    const count = await importPortableBackup(await parsePortableBackupText(JSON.stringify(backup)))
    expect(count).toBe(3)
    expect(await db.stores.get(store.id)).toMatchObject({ name: 'محل النقل' })
    expect(await db.syncOutbox.get('outbox-restore')).toMatchObject({
      idempotencyKey: 'sale-idem-preserved', attempts: 2, status: 'pending',
    })
    expect(await db.syncCursors.get(store.id)).toMatchObject({ revision: 31 })
  })

  it('يرفض الاستعادة فوق أي بيانات موجودة دون استبدالها أو مزجها', async () => {
    await db.stores.put(store as never)
    const backup = await createPortableBackup()
    await db.products.put({
      id: 'local-product', storeId: store.id, name: 'بيانات الجهاز الحالية',
    } as never)

    await expect(importPortableBackup(backup)).rejects.toThrow('يحتوي على بيانات محلية')
    expect(await db.products.get('local-product')).toBeDefined()
    expect(await db.stores.get(store.id)).toMatchObject({ name: 'محل النقل' })
  })

  it('يرفض JSON التالف والإصدار غير المدعوم والجداول الناقصة', async () => {
    await expect(parsePortableBackupText('{broken')).rejects.toThrow('JSON صالح')
    const backup = await createPortableBackup()
    expect(validatePortableBackup({ ...backup, schemaVersion: 99 }).valid).toBe(false)
    const missingTables = { ...backup.tables } as Partial<typeof backup.tables>
    delete missingTables.syncOutbox
    expect(validatePortableBackup({ ...backup, tables: missingTables }).valid).toBe(false)
  })

  it('يتحقق من بصمة SHA-256 ويرفض تعديل المحتوى بعد التصدير', async () => {
    await db.stores.put(store as never)
    const backup = await createPortableBackup()
    expect(await verifyPortableBackupIntegrity(backup)).toBe(true)
    const altered = {
      ...backup,
      tables: { ...backup.tables, stores: [{ ...store, name: 'محتوى تم العبث به' }] },
    }
    expect(validatePortableBackup(altered).valid).toBe(true)
    expect(await verifyPortableBackupIntegrity(altered)).toBe(false)
    await expect(importPortableBackup(altered)).rejects.toThrow('بصمة سلامة الملف')
  })

  it('يرفض العلاقات المرجعية المكسورة بين المنتج والمتغير قبل الاستيراد', async () => {
    await db.stores.put(store as never)
    await db.products.put({
      id: 'product-valid', storeId: store.id, name: 'منتج',
      createdAt: timestamp, updatedAt: timestamp,
    } as never)
    await db.productVariants.put({
      id: 'variant-valid', storeId: store.id, productId: 'product-valid',
      name: 'عبوة', createdAt: timestamp, updatedAt: timestamp,
    } as never)
    const backup = await createPortableBackup()
    const broken = {
      ...backup,
      tables: {
        ...backup.tables,
        productVariants: [{ ...backup.tables.productVariants[0], productId: 'missing-product' }],
      },
    }
    expect(validatePortableBackup(broken).valid).toBe(false)
    await expect(importPortableBackup(broken)).rejects.toThrow('منتج غير موجود')
    expect(await db.stores.count()).toBe(1)
  })

  it('يرفض علاقات الموظفين والقيود التابعة المكسورة', async () => {
    await db.stores.put(store as never)
    await db.employees.put({
      id: 'employee-valid', storeId: store.id, fullName: 'موظف', status: 'active',
      createdAt: timestamp, updatedAt: timestamp,
    } as never)
    await db.employeePayTerms.put({
      id: 'term-valid', storeId: store.id, employeeId: 'missing-employee',
      frequency: 'monthly', amountYer: 100, workUnit: 'day',
      standardUnitsPerPeriod: 30, effectiveFrom: '2026-12-01',
      createdAt: timestamp, updatedAt: timestamp,
    } as never)
    const backup = await createPortableBackup()
    expect(validatePortableBackup(backup)).toMatchObject({ valid: false, message: 'شرط أجر يشير إلى موظف غير موجود.' })
  })

  it('يرفض تلف بيانات المزامنة أو اختلاف عدد الصفوف قبل أي كتابة', async () => {
    const backup = await createPortableBackup()
    const invalid = {
      ...backup,
      tables: {
        ...backup.tables,
        stores: [store],
        syncOutbox: [{
          id: 'bad-outbox', storeId: store.id, eventType: 'sale.created',
          idempotencyKey: '', payload: {}, status: 'pending',
        }],
      },
      tableCounts: {
        ...backup.tableCounts,
        stores: 1,
        syncOutbox: 1,
      },
    }
    expect(validatePortableBackup(invalid).valid).toBe(false)
    await expect(importPortableBackup(invalid)).rejects.toThrow()
    expect(await db.stores.count()).toBe(0)
  })

  it('يتراجع عن كل الجداول إذا فشلت كتابة جدول في منتصف الاستعادة', async () => {
    await db.stores.put(store as never)
    await db.syncCursors.put({ storeId: store.id, revision: 8, updatedAt: timestamp })
    const backup = await createPortableBackup()
    await db.close()
    await db.delete()
    await db.open()

    const target = db.employeeLedgerEntries
    const original = target.bulkPut.bind(target)
    target.bulkPut = (async () => { throw new Error('simulated table write failure') }) as typeof target.bulkPut

    try {
      await expect(importPortableBackup(backup)).rejects.toThrow('simulated table write failure')
    } finally {
      target.bulkPut = original
    }
    expect(await db.stores.count()).toBe(0)
    expect(await db.syncCursors.count()).toBe(0)
  })
})

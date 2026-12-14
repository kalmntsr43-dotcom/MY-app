import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { processStoreSync } from './syncWorker'
import { createSameDeviceRecoveryBackup } from './sameDeviceRecoveryBackup'
import {
  createPortableOfflineBackup,
  createPortableFromRecoverySnapshot,
  discardExactImportedPortableStore,
  restorePortableOfflineBackup,
  validatePortableOfflineBackup,
} from './portableOfflineBackup'

const timestamp = '2026-12-10T10:00:00.000Z'

async function seedLinkedStore() {
  await db.stores.put({
    id: 'store-1', storeId: 'store-1', createdAt: timestamp, updatedAt: timestamp,
    name: 'محل النقل', activity: 'grocery', role: 'owner', ownerUserId: 'old-account',
    syncStatus: 'linked', preventNegativeStock: true, onboardingCompleted: true,
    syncBootstrap: {
      setupIdempotencyKey: 'old-setup-key',
      snapshotRequestKey: 'link-bootstrap:old-setup-key',
      requestStartedAt: timestamp,
      snapshotId: 'old-snapshot',
      baseRevision: 7,
    },
  })
  await db.syncCursors.put({ storeId: 'store-1', revision: 7, updatedAt: timestamp })
  await db.operations.put({
    id: 'setup-marker', storeId: 'setup', createdAt: timestamp, updatedAt: timestamp,
    dateKey: '2026-12-10', operation: 'opening', idempotencyKey: 'old-setup-key',
    referenceId: 'store-1',
  })
  await db.products.put({
    id: 'product-1', storeId: 'store-1', createdAt: timestamp, updatedAt: timestamp,
    name: 'منتج', quantity: 4, unit: 'piece', unitsPerCarton: 1, stockValue: 400,
    lastKnownCost: 100, retailPrice: 150, wholesalePrice: 130, reorderLevel: 0, archived: false,
  })
}

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('النقل المحمول دون هوية الجهاز المصدر', () => {
  it('uses only the captured authorized recovery snapshot even if the device changes afterward', async () => {
    await seedLinkedStore()
    const source = await createSameDeviceRecoveryBackup('test-device')
    await db.stores.update('store-1', { ownerUserId: 'another-account' })
    await db.products.update('product-1', { name: 'changed after capture' })
    const portable = await createPortableFromRecoverySnapshot(source)
    expect(portable.tables.products[0]).toMatchObject({ name: 'منتج' })
    expect(portable.tables.stores[0]).not.toHaveProperty('ownerUserId')
    expect(await db.products.get('product-1')).toMatchObject({ name: 'changed after capture' })
    expect((await validatePortableOfflineBackup(portable)).valid).toBe(true)
  })

  it('refuses portable conversion of a captured snapshot containing pending operations', async () => {
    await seedLinkedStore()
    await db.syncOutbox.put({
      id: 'event-1', storeId: 'store-1', eventType: 'sale.created',
      idempotencyKey: 'sale-key', payload: { saleId: 'sale-1' }, status: 'pending',
      attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp, updatedAt: timestamp,
    })
    const source = await createSameDeviceRecoveryBackup('test-device')
    await db.syncOutbox.clear()
    await expect(createPortableFromRecoverySnapshot(source)).rejects.toThrow('أحداث مزامنة')
  })

  it('يصدر 26 جدولاً تجارياً ويحذف بيانات هوية الربط وعلامة الإعداد', async () => {
    await seedLinkedStore()
    const backup = await createPortableOfflineBackup()
    expect(Object.keys(backup.tables)).toHaveLength(26)
    expect(backup.tables.syncOutbox).toBeUndefined()
    expect(backup.tables.syncCursors).toBeUndefined()
    expect(backup.tables.syncEntityMappings).toBeUndefined()
    expect(backup.tables.operationIntents).toBeUndefined()
    expect(backup.tables.stores[0]).toMatchObject({ syncStatus: 'pending_link' })
    expect(backup.tables.stores[0]).not.toHaveProperty('ownerUserId')
    expect(backup.tables.stores[0]).not.toHaveProperty('syncBootstrap')
    expect(backup.tables.operations).toHaveLength(0)
    expect(backup.checksum).toMatch(/^[a-f0-9]{64}$/)
    expect((await validatePortableOfflineBackup(backup)).valid).toBe(true)
  })

  it('SYNC07 strips source cache identity in both portable export paths and preserves the recovery archive', async () => {
    await seedLinkedStore()
    const cacheAccess = { userId: 'old-account', role: 'owner' } as const
    await db.stores.update('store-1', { cacheAccess })
    const recovery = await createSameDeviceRecoveryBackup('test-device')
    const direct = await createPortableOfflineBackup()
    const converted = await createPortableFromRecoverySnapshot(recovery)
    for (const backup of [direct, converted]) {
      expect(backup.tables.stores[0]).not.toHaveProperty('cacheAccess')
      expect((await validatePortableOfflineBackup(backup)).valid).toBe(true)
    }
    expect(recovery.tables.stores[0]).toMatchObject({ cacheAccess })
    expect(await db.stores.get('store-1')).toMatchObject({ cacheAccess })
    await db.delete()
    await db.open()
    await restorePortableOfflineBackup(direct)
    expect(await db.stores.get('store-1')).not.toHaveProperty('cacheAccess')
  })

  it('SYNC07 refuses a portable file carrying source cache identity before writing records', async () => {
    await seedLinkedStore()
    const backup = await createPortableOfflineBackup()
    const scoped = {
      ...backup,
      tables: { ...backup.tables, stores: [{ ...(backup.tables.stores[0] as Record<string, unknown>),
        cacheAccess: { userId: 'old-account', role: 'owner' } }] },
    }
    const result = await validatePortableOfflineBackup(scoped)
    expect(result.valid).toBe(false)
    expect(result.message).toContain('دون مالك حساب')
    await db.delete()
    await db.open()
    await expect(restorePortableOfflineBackup(scoped)).rejects.toThrow('دون مالك حساب')
    expect(await db.stores.count()).toBe(0)
    expect(await db.products.count()).toBe(0)
    expect(await db.syncCursors.count()).toBe(0)
  })

  it('يرفض التصدير إذا بقي أي حدث Outbox حتى لو كان pending', async () => {
    await seedLinkedStore()
    await db.syncOutbox.put({
      id: 'event-1', storeId: 'store-1', eventType: 'sale.created',
      idempotencyKey: 'sale-key', payload: { saleId: 'sale-1' }, status: 'pending',
      attempts: 0, nextAttemptAt: timestamp, createdAt: timestamp, updatedAt: timestamp,
    })
    await expect(createPortableOfflineBackup()).rejects.toThrow('أحداث مزامنة')
  })

  it('يرفض التصدير إذا وجدت نية عملية غير مؤكدة', async () => {
    await seedLinkedStore()
    await db.operationIntents.put({
      id: 'intent-1', storeId: 'store-1', operationType: 'sale', fingerprint: 'fingerprint',
      idempotencyKey: 'intent-key', payload: {}, executionState: 'completed',
      createdAt: timestamp, updatedAt: timestamp,
    })
    await expect(createPortableOfflineBackup()).rejects.toThrow('عمليات لم يتم إقرار')
  })

  it('يرفض التصدير دون ارتباط ومؤشر سحابي موثوق', async () => {
    await seedLinkedStore()
    await db.syncCursors.clear()
    await expect(createPortableOfflineBackup()).rejects.toThrow('اكتمال الربط السحابي')
  })

  it('يرفض تصدير محل pending_link حتى مع وجود مؤشر محلي', async () => {
    await seedLinkedStore()
    const store = await db.stores.get('store-1')
    if (!store) throw new Error('missing test store')
    await db.stores.put({ ...store, syncStatus: 'pending_link' })
    await expect(createPortableOfflineBackup()).rejects.toThrow('اكتمال الربط السحابي')
  })

  it('يرفض تغيير محتوى الملف بعد بصمة التصدير', async () => {
    await seedLinkedStore()
    const backup = await createPortableOfflineBackup()
    const tampered = {
      ...backup,
      tables: { ...backup.tables, stores: [{ ...(backup.tables.stores[0] as Record<string, unknown>), name: 'تغيير' }] },
    }
    const result = await validatePortableOfflineBackup(tampered)
    expect(result.valid).toBe(false)
    expect(result.message).toContain('بصمة')
  })

  it('يستورد إلى قاعدة فارغة فقط ويترك المزامنة محظورة دون هوية المصدر', async () => {
    await seedLinkedStore()
    const backup = await createPortableOfflineBackup()
    await db.delete()
    await db.open()
    const count = await restorePortableOfflineBackup(backup)
    expect(count).toBeGreaterThan(0)
    expect(await db.stores.get('store-1')).toMatchObject({
      syncStatus: 'pending_link', name: 'محل النقل',
    })
    expect(await db.stores.get('store-1')).not.toHaveProperty('ownerUserId')
    expect(await db.stores.get('store-1')).not.toHaveProperty('syncBootstrap')
    expect(await db.syncOutbox.count()).toBe(0)
    expect(await db.syncEntityMappings.count()).toBe(0)
    expect(await db.syncCursors.count()).toBe(0)
    expect(await db.operationIntents.count()).toBe(0)
    expect(await db.operations.count()).toBe(0)
    const sync = await processStoreSync('store-1')
    expect(sync.bootstrapped).toBe(false)
    expect(sync.revision).toBeNull()
  })

  it('يرفض الاستيراد إلى قاعدة غير فارغة دون تغيير بياناتها', async () => {
    await seedLinkedStore()
    const backup = await createPortableOfflineBackup()
    await db.delete()
    await db.open()
    await db.stores.put({
      id: 'existing', storeId: 'existing', createdAt: timestamp, updatedAt: timestamp,
      name: 'بيانات حالية', activity: 'grocery', role: 'owner', preventNegativeStock: true,
    })
    await expect(restorePortableOfflineBackup(backup)).rejects.toThrow('ليست فارغة')
    expect(await db.stores.get('existing')).toBeDefined()
    expect(await db.stores.get('store-1')).toBeUndefined()
  })
})

 describe('explicit cloud-only continuation from an exact imported archive',()=>{
  async function imported(){
    await seedLinkedStore()
    const backup=await createPortableOfflineBackup()
    await db.delete();await db.open()
    await restorePortableOfflineBackup(backup)
    return backup
  }
  it('removes only the exact imported local copy and preserves other stores',async()=>{
    const backup=await imported()
    const store=(await db.stores.get('store-1'))!
    await db.stores.add({...store,id:'other-store',storeId:'other-store',name:'other'})
    expect(await discardExactImportedPortableStore(backup,'store-1')).toBe(2)
    expect(await db.stores.get('store-1')).toBeUndefined()
    expect(await db.products.get('product-1')).toBeUndefined()
    expect(await db.stores.get('other-store')).toMatchObject({name:'other'})
    expect(await discardExactImportedPortableStore(backup,'store-1')).toBe(0)
  })
  it('rejects an edited or newly added local row atomically',async()=>{
    const backup=await imported()
    await db.products.update('product-1',{quantity:8})
    await expect(discardExactImportedPortableStore(backup,'store-1')).rejects.toThrow('تغيّرت النسخة المحلية')
    expect(await db.products.get('product-1')).toMatchObject({quantity:8})
    expect(await db.stores.get('store-1')).toBeDefined()
  })
  it('rejects a linked cursor, pending work or a claimed owner without clearing records',async()=>{
    const backup=await imported()
    await db.syncCursors.put({storeId:'store-1',revision:1,updatedAt:timestamp})
    await expect(discardExactImportedPortableStore(backup,'store-1')).rejects.toThrow('هوية ربط')
    await db.syncCursors.clear()
    await db.syncOutbox.put({id:'pending',storeId:'store-1',eventType:'expense.created',idempotencyKey:'pending-key',payload:{},status:'pending',attempts:0,nextAttemptAt:timestamp,createdAt:timestamp,updatedAt:timestamp})
    await expect(discardExactImportedPortableStore(backup,'store-1')).rejects.toThrow('هوية ربط')
    await db.syncOutbox.clear()
    await db.stores.update('store-1',{ownerUserId:'someone'})
    await expect(discardExactImportedPortableStore(backup,'store-1')).rejects.toThrow('ليس محل نقل')
    expect(await db.products.count()).toBe(1)
  })
})

it('E13 retains note and legacy absence through portable transfer', async () => {
    await seedLinkedStore()
    await db.customers.add({id:'note-customer',storeId:'store-1',name:'عميل',balance:50,creditLimit:0,createdAt:timestamp,updatedAt:timestamp})
    await db.debts.add({id:'note-debt',storeId:'store-1',partyType:'customer',partyId:'note-customer',referenceId:'store-1',originalAmount:30,remainingAmount:30,dateKey:'2026-12-10',settled:false,note:'ملاحظة محفوظة',createdAt:timestamp,updatedAt:timestamp})
    await db.debts.add({id:'legacy-debt',storeId:'store-1',partyType:'customer',partyId:'note-customer',referenceId:'store-1',originalAmount:20,remainingAmount:20,dateKey:'2026-12-10',settled:false,createdAt:timestamp,updatedAt:timestamp})
    const backup = await createPortableOfflineBackup()
    await db.delete(); await db.open()
    await restorePortableOfflineBackup(backup)
    expect(await db.debts.get('note-debt')).toMatchObject({note:'ملاحظة محفوظة',remainingAmount:30})
    expect((await db.debts.get('legacy-debt'))?.note).toBeUndefined()
    expect((await db.customers.get('note-customer'))?.balance).toBe(50)
})

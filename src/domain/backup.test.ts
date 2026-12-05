import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../data/db'
import { createBackup, importBackup, validateBackup } from './backup'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('النسخ الاحتياطي', () => {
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
    const backup = await createBackup()
    expect(validateBackup(backup).valid).toBe(true)
    expect(validateBackup({ app: 'other', schemaVersion: 1, tables: {} }).valid).toBe(false)

    await db.stores.clear()
    const count = await importBackup(backup)
    expect(count).toBeGreaterThan(0)
    expect(await db.stores.count()).toBe(1)
  })
})

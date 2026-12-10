import { describe, expect, it } from 'vitest'
import { PORTABLE_BACKUP_TABLES } from '../../data/portableBackup'
import { isPortableRestoreDatabaseEmpty } from './portableRestoreGate'

describe('بوابة استعادة النسخة المحمولة قبل التهيئة الأولى', () => {
  it('تسمح بالعرض فقط عندما تكون جميع جداول Dexie فارغة', () => {
    const empty = Object.fromEntries(PORTABLE_BACKUP_TABLES.map((name) => [name, 0]))
    expect(isPortableRestoreDatabaseEmpty(empty)).toBe(true)
  })

  it('تمنع البوابة إذا احتوى أي جدول، بما فيه Outbox، على سجل', () => {
    const counts = Object.fromEntries(PORTABLE_BACKUP_TABLES.map((name) => [name, 0]))
    counts.syncOutbox = 1
    expect(isPortableRestoreDatabaseEmpty(counts)).toBe(false)
    counts.syncOutbox = 0
    counts.products = 1
    expect(isPortableRestoreDatabaseEmpty(counts)).toBe(false)
  })

  it('تتعامل مع غياب عداد جدول باعتباره غير فارغ/غير آمن', () => {
    const incomplete = Object.fromEntries(PORTABLE_BACKUP_TABLES.map((name) => [name, 0]))
    delete incomplete.syncCursors
    expect(isPortableRestoreDatabaseEmpty(incomplete)).toBe(false)
  })
})

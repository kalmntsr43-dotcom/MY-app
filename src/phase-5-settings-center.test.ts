import { describe, expect, it } from 'vitest'

const files = import.meta.glob([
  './features/settings/SettingsScreen.tsx',
  './domain/backup.ts',
  './data/db.ts',
], { eager: true, query: '?raw', import: 'default' })
const settings = files['./features/settings/SettingsScreen.tsx'] as string
const backup = files['./domain/backup.ts'] as string
const database = files['./data/db.ts'] as string

describe('phase 5 — settings center and access boundaries', () => {
  it('organizes settings into direct, named groups', () => {
    for (const id of ['shop-settings', 'staff-access', 'daily-reminders', 'backup-center', 'data-protection']) {
      expect(settings).toContain(`id="${id}"`)
      expect(settings).toContain(`#${id}`)
    }
  })

  it('makes clear that the current local role selector is not secure employee authorization', () => {
    expect(settings).toContain('ليس حساب موظف أو صلاحية خادمية')
    expect(settings).toContain('إدارة الحسابات الفعلية غير مفعّلة')
    expect(settings).toContain('ديون العملاء والموردين أرصدة تجارية مستقلة')
    expect(settings).not.toContain('>إضافة موظف<')
    expect(settings).not.toContain('>دعوة موظف<')
    expect(settings).toContain('يُحفظ هذا الدور في سجل المحل المحلي')
    expect(settings).toContain('await db.stores.put(updated)')
  })

  it('describes store-scoped employee membership as a requirement without presenting a fake action', () => {
    expect(settings).toContain('عضوية صريحة في متجر محدد')
    expect(settings).toContain('صلاحيات خادمية لكل دور ولكل متجر')
  })

  it('warns that restore replaces all local store data and requires explicit acknowledgement', () => {
    expect(settings).toContain('جميع المحلات المحلية الحالية')
    expect(settings).toContain('checked={importAcknowledged}')
    expect(settings).toContain('disabled={!importAcknowledged}')
    expect(settings).toContain('if (!preview || !importAcknowledged) return')
  })

  it('keeps import atomic and validates the complete backup before replacement', () => {
    expect(backup).toContain('const validation = validateBackup(payload)')
    expect(backup).toContain("db.transaction('rw'")
    expect(backup).toContain('await table.clear()')
    expect(backup).toContain('await table.bulkPut(payload.tables[name])')
  })

  it('keeps employee payroll records in separate store-scoped local tables', () => {
    expect(database).toContain("employees: 'id, storeId")
    expect(database).toContain('employeePayTerms:')
    expect(database).toContain('employeeWorkEntries:')
    expect(database).toContain('employeeLedgerEntries:')
    expect(database).not.toContain('employeeAccounts:')
  })
  it('clears any prior preview and acknowledgement when the user opens the file picker again', () => {
    expect(settings).toContain("onClick={() => {")
    expect(settings).toContain("setPreview(null)")
    expect(settings).toContain("setImportAcknowledged(false)")
    expect(settings).toContain("if (fileRef.current) fileRef.current.value = ''")
  })

  it('keeps the settings page aligned with the approved navy-orange identity', () => {
    expect(settings).not.toContain('teal-')
    expect(settings).not.toContain('#0B6B65')
    expect(settings).toContain('bg-[#C94D0B]')
  })

})

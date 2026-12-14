/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const files = import.meta.glob([
  './features/settings/SettingsScreen.tsx',
  './data/sameDeviceRecoveryBackup.ts',
  './data/portableOfflineBackup.ts',
  './data/db.ts',
], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>
const settings = files['./features/settings/SettingsScreen.tsx']
const recovery = files['./data/sameDeviceRecoveryBackup.ts']
const portable = files['./data/portableOfflineBackup.ts']
const database = files['./data/db.ts']
const styles = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')

describe('phase 5 — settings center and access boundaries', () => {
  it('connects every settings shortcut to a real section or control', () => {
    for (const id of ['appearance-settings', 'shop-settings', 'sale-settings', 'inventory-settings', 'print-settings', 'staff-access', 'report-details-settings', 'daily-reminders', 'sync-settings', 'backup-center', 'data-protection', 'account-settings']) {
      expect(settings).toContain(`id="${id}"`)
      expect(settings).toContain(`id: '${id}'`)
      expect(settings).toContain(`activeSection !== '${id}'`)
    }
    expect(settings).toContain('aria-controls={id}')
    expect(settings).toContain('onClick={()=>openSection(id)}')
    expect(settings).toContain('document.getElementById(id)')
    expect(settings).toContain('target.focus({ preventScroll: true })')
  })

  it('displays the workspace role without a local privilege mutation', () => {
    expect(settings).toContain('لا يمكن تغيير صلاحيتك محلياً')
    expect(settings).toContain('إدارة الحسابات الفعلية غير مفعّلة')
    expect(settings).toContain('عضوية صريحة في متجر محدد')
    expect(settings).toContain('صلاحيات خادمية لكل دور ولكل متجر')
    expect(settings).not.toContain('setRoleForStore')
    expect(settings).not.toContain('await db.stores.put(updated)')
    expect(settings).toContain('onStoreChange(authorized)')
    expect(settings).not.toContain('onStoreChange(next)')
  })

  it('requires explicit confirmation before replacing the current device database', () => {
    expect(settings).toContain('checked={restoreConfirmed}')
    expect(settings).toContain('disabled={!restoreConfirmed || restoring}')
    expect(settings).toContain('if (!preview || !restoreConfirmed || restoring) return')
    expect(settings).toContain('استبدال كاملة وغير قابلة للتراجع')
  })

  it('validates same-device backups and restores all tables in one transaction', () => {
    expect(recovery).toContain('validateSameDeviceRecoveryBackup')
    expect(recovery).toContain("db.transaction('rw'")
    expect(recovery).toContain('await db.table(name).clear()')
    expect(recovery).toContain('await db.table(name).bulkPut')
    expect(recovery).toContain('deviceId')
    expect(recovery).toContain('checksum')
  })

  it('keeps portable transfer separate from device identity and pending sync state', () => {
    expect(portable).toContain('portable_offline_transfer')
    expect(portable).toContain('syncOutbox: []')
    expect(portable).toContain('syncEntityMappings: []')
    expect(portable).toContain('توجد أحداث مزامنة معلقة')
    expect(portable).toContain('pending_link')
  })

  it('stores the employee ledger as separate local records', () => {
    expect(database).toContain('employees:')
    expect(database).toContain('employeePayTerms:')
    expect(database).toContain('employeeWorkEntries:')
    expect(database).toContain('employeeLedgerEntries:')
  })

  it('clears prior preview and acknowledgement when the same-device file picker is reopened', () => {
    expect(settings).toContain('setPreview(null)')
    expect(settings).toContain('setRestoreConfirmed(false)')
    expect(settings).toContain('if (fileRef.current) fileRef.current.value =')
  })

  it('SYNC07 exposes unresolved local operations and distinguishes sync from device recovery', () => {
    expect(settings).toContain("db.operationIntents.where('storeId').equals(store.id).count()")
    expect(settings).toContain("إقرار نتائجها")
    expect(settings).toContain("(summary?.total ?? 0) > 0 || (intentCount ?? 0) > 0")
    expect(settings).toContain('قد تفقد ما لم يصل إلى الخادم')
    expect(settings).toContain('المزامنة ليست نسخة احتياطية مستقلة')
    expect(settings).toContain('نسخة استعادة الجهاز نفسه لا تُستورد على جهاز مختلف')
    expect(settings).toContain('setIntentCount(null); setFailed(true)')
  })

  it('uses shared theme-aware primary controls in settings', () => {
    expect(settings).not.toContain('teal-')
    expect(settings).not.toContain('#0B6B65')
    expect(settings).toContain('ui-button ui-button-primary')
    expect(styles).toContain('.ui-button-primary { background:var(--control-primary)')
    expect(settings).toContain('aria-pressed={palette === item.id}')
  })
})

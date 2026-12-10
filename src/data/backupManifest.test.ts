import { describe, expect, it } from 'vitest'
import {
  BACKUP_TABLE_MANIFEST,
  BACKUP_TABLE_NAMES,
  getBackupTableDisposition,
  validateBackupTableInventory,
} from './backupManifest'

describe('backup table manifest', () => {
  it('declares the complete Dexie v10 inventory exactly once', () => {
    expect(BACKUP_TABLE_MANIFEST).toHaveLength(30)
    expect(new Set(BACKUP_TABLE_NAMES).size).toBe(30)
    expect(validateBackupTableInventory(BACKUP_TABLE_NAMES).valid).toBe(true)
  })

  it('detects a newly added live Dexie table missing from the manifest', () => {
    const result = validateBackupTableInventory([...BACKUP_TABLE_NAMES, 'futureTable'])
    expect(result.valid).toBe(false)
    expect(result.missing).toEqual(['futureTable'])
  })

  it('detects a manifest entry that is no longer present in Dexie', () => {
    const result = validateBackupTableInventory(BACKUP_TABLE_NAMES.filter((name) => name !== 'productVariants'))
    expect(result.valid).toBe(false)
    expect(result.unexpected).toEqual(['productVariants'])
  })

  it('rejects duplicate live table names and duplicate manifest entries', () => {
    expect(validateBackupTableInventory([...BACKUP_TABLE_NAMES, 'sales']).duplicates).toEqual(['sales'])
    const duplicatedManifest = [...BACKUP_TABLE_MANIFEST, BACKUP_TABLE_MANIFEST[0]]
    expect(validateBackupTableInventory(BACKUP_TABLE_NAMES, duplicatedManifest).duplicates).toEqual(['stores'])
  })

  it('includes all 30 tables for same-device recovery', () => {
    const disposition = getBackupTableDisposition('same_device_recovery')
    expect(disposition.included).toHaveLength(30)
    expect(disposition.excluded).toEqual([])
  })

  it('excludes device-local sync state explicitly from portable transfer', () => {
    const disposition = getBackupTableDisposition('portable_offline_transfer')
    expect(disposition.included).toHaveLength(26)
    expect(disposition.excluded).toEqual([
      { name: 'syncOutbox', reason: 'sync_state' },
      { name: 'syncEntityMappings', reason: 'device_identity' },
      { name: 'syncCursors', reason: 'device_identity' },
      { name: 'operationIntents', reason: 'requires_quiescent_operations' },
    ])
  })
})

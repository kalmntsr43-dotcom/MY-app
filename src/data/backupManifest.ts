export type BackupMode = 'same_device_recovery' | 'portable_offline_transfer'
export type BackupTableClassification = 'business' | 'financial' | 'inventory' | 'audit' | 'workflow' | 'device_sync'

export interface BackupTableDefinition {
  name: string
  classification: BackupTableClassification
  sameDevice: 'include'
  portable: 'include' | 'exclude'
  portableExclusionReason?: 'device_identity' | 'sync_state' | 'requires_quiescent_operations'
}

export const BACKUP_TABLE_MANIFEST_VERSION = 1

/**
 * Explicit inventory of every persistent Dexie table in ShopDatabase schema v10.
 * This manifest is descriptive only until a later phase wires it into backup IO.
 */
export const BACKUP_TABLE_MANIFEST: readonly BackupTableDefinition[] = [
  { name: 'stores', classification: 'business', sameDevice: 'include', portable: 'include' },
  { name: 'products', classification: 'business', sameDevice: 'include', portable: 'include' },
  { name: 'productVariants', classification: 'inventory', sameDevice: 'include', portable: 'include' },
  { name: 'customers', classification: 'business', sameDevice: 'include', portable: 'include' },
  { name: 'suppliers', classification: 'business', sameDevice: 'include', portable: 'include' },
  { name: 'sales', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'purchases', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'debts', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'payments', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'paymentAllocations', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'cashAccounts', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'cashMovements', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'expenses', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'operations', classification: 'audit', sameDevice: 'include', portable: 'include' },
  { name: 'saleReturns', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'purchaseReturns', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'damages', classification: 'inventory', sameDevice: 'include', portable: 'include' },
  { name: 'audits', classification: 'audit', sameDevice: 'include', portable: 'include' },
  { name: 'suspendedCarts', classification: 'workflow', sameDevice: 'include', portable: 'include' },
  { name: 'stockMovements', classification: 'inventory', sameDevice: 'include', portable: 'include' },
  { name: 'stockCounts', classification: 'inventory', sameDevice: 'include', portable: 'include' },
  { name: 'dayCloses', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'employees', classification: 'business', sameDevice: 'include', portable: 'include' },
  { name: 'employeePayTerms', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'employeeWorkEntries', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'employeeLedgerEntries', classification: 'financial', sameDevice: 'include', portable: 'include' },
  { name: 'syncOutbox', classification: 'device_sync', sameDevice: 'include', portable: 'exclude', portableExclusionReason: 'sync_state' },
  { name: 'syncEntityMappings', classification: 'device_sync', sameDevice: 'include', portable: 'exclude', portableExclusionReason: 'device_identity' },
  { name: 'syncCursors', classification: 'device_sync', sameDevice: 'include', portable: 'exclude', portableExclusionReason: 'device_identity' },
  { name: 'operationIntents', classification: 'device_sync', sameDevice: 'include', portable: 'exclude', portableExclusionReason: 'requires_quiescent_operations' },
] as const

export const BACKUP_TABLE_NAMES = BACKUP_TABLE_MANIFEST.map((entry) => entry.name)

export interface BackupManifestValidation {
  valid: boolean
  missing: string[]
  unexpected: string[]
  duplicates: string[]
}

export function validateBackupTableInventory(
  liveTableNames: readonly string[],
  manifest: readonly BackupTableDefinition[] = BACKUP_TABLE_MANIFEST,
): BackupManifestValidation {
  const manifestNames = manifest.map((entry) => entry.name)
  const liveSet = new Set(liveTableNames)
  const manifestSet = new Set(manifestNames)
  const duplicates = [
    ...liveTableNames.filter((name, index) => liveTableNames.indexOf(name) !== index),
    ...manifestNames.filter((name, index) => manifestNames.indexOf(name) !== index),
  ]
  const missing = [...liveSet].filter((name) => !manifestSet.has(name)).sort()
  const unexpected = [...manifestSet].filter((name) => !liveSet.has(name)).sort()

  return {
    valid: missing.length === 0 && unexpected.length === 0 && duplicates.length === 0,
    missing,
    unexpected,
    duplicates: [...new Set(duplicates)].sort(),
  }
}

export function getBackupTableDisposition(mode: BackupMode): {
  included: string[]
  excluded: Array<{ name: string; reason: NonNullable<BackupTableDefinition['portableExclusionReason']> }>
} {
  const included: string[] = []
  const excluded: Array<{ name: string; reason: NonNullable<BackupTableDefinition['portableExclusionReason']> }> = []

  for (const entry of BACKUP_TABLE_MANIFEST) {
    const disposition = mode === 'same_device_recovery' ? entry.sameDevice : entry.portable
    if (disposition === 'include') {
      included.push(entry.name)
      continue
    }
    if (!entry.portableExclusionReason) {
      throw new Error(`Backup manifest exclusion requires a reason: ${entry.name}`)
    }
    excluded.push({ name: entry.name, reason: entry.portableExclusionReason })
  }

  return { included, excluded }
}

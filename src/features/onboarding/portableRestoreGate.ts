import { PORTABLE_BACKUP_TABLES } from '../../data/portableBackup'

/** Offer first-run restore only when every current Dexie table has zero rows. */
export function isPortableRestoreDatabaseEmpty(counts: Record<string, number>): boolean {
  return PORTABLE_BACKUP_TABLES.every((name) => counts[name] === 0)
}

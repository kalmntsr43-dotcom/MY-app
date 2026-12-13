export type FirstRunActivity =
  | 'grocery' | 'electronics' | 'clothing' | 'perfume'
  | 'household' | 'wholesale' | 'mixed' | 'restaurant' | 'pharmacy'

export interface FirstRunDraft {
  version: 2
  storeId: string
  idempotencyKey: string
  storeName: string
  activity: FirstRunActivity
  activityChosen: boolean
  openingCash: string
  savedAt: string
}

export const FIRST_RUN_DRAFT_KEY = 'daftar-al-mahall:first-run-draft:v1'

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const activities = new Set<FirstRunActivity>([
  'grocery', 'electronics', 'clothing', 'perfume', 'household', 'wholesale', 'mixed', 'restaurant', 'pharmacy',
])

export function readFirstRunDraft(storage: DraftStorage): FirstRunDraft | null {
  try {
    const raw = storage.getItem(FIRST_RUN_DRAFT_KEY)
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const draft = value as Record<string, unknown>
    if ((draft.version !== 1 && draft.version !== 2) ||
        typeof draft.storeName !== 'string' ||
        typeof draft.activity !== 'string' ||
        !activities.has(draft.activity as FirstRunActivity) ||
        typeof draft.openingCash !== 'string' ||
        !/^[0-9٠-٩۰-۹]+$/.test(draft.openingCash.trim()) ||
        typeof draft.savedAt !== 'string') return null
    return {
      version: 2,
      storeId: typeof draft.storeId === 'string' && draft.storeId ? draft.storeId : crypto.randomUUID(),
      idempotencyKey: typeof draft.idempotencyKey === 'string' && draft.idempotencyKey ? draft.idempotencyKey : crypto.randomUUID(),
      storeName: draft.storeName.slice(0, 160),
      activity: draft.activity as FirstRunActivity,
      // Older drafts did not distinguish a default from an explicit choice. Require confirmation.
      activityChosen: draft.activityChosen === true,
      openingCash: draft.openingCash.slice(0, 24),
      savedAt: draft.savedAt,
    }
  } catch {
    return null
  }
}

export function saveFirstRunDraft(
  value: Pick<FirstRunDraft, 'storeId' | 'idempotencyKey' | 'storeName' | 'activity' | 'openingCash'> & { activityChosen?: boolean },
  storage: DraftStorage,
): void {
  const draft: FirstRunDraft = {
    version: 2,
    storeId: value.storeId,
    idempotencyKey: value.idempotencyKey,
    storeName: value.storeName.slice(0, 160),
    activity: value.activity,
    activityChosen: value.activityChosen ?? false,
    openingCash: value.openingCash.slice(0, 24),
    savedAt: new Date().toISOString(),
  }
  storage.setItem(FIRST_RUN_DRAFT_KEY, JSON.stringify(draft))
}

export function clearFirstRunDraft(storage: DraftStorage): void {
  storage.removeItem(FIRST_RUN_DRAFT_KEY)
}

import { describe, expect, it } from 'vitest'
import {
  clearFirstRunDraft,
  FIRST_RUN_DRAFT_KEY,
  readFirstRunDraft,
  saveFirstRunDraft,
} from './onboardingDraft'

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key) },
    setItem: (key, value) => { values.set(key, String(value)) },
  }
}

describe('مسودة إعداد المحل', () => {
  it('يحفظ ويستعيد بيانات الإعداد محلياً', () => {
    const storage = memoryStorage()
    saveFirstRunDraft({ storeId: 'local-store-1', idempotencyKey: 'setup-key-1', storeName: 'بقالة النور', activity: 'grocery', activityChosen: true, openingCash: '١٥٠٠' }, storage)
    expect(readFirstRunDraft(storage)).toMatchObject({
      version: 2,
      storeId: 'local-store-1',
      idempotencyKey: 'setup-key-1',
      storeName: 'بقالة النور',
      activity: 'grocery',
      activityChosen: true,
      openingCash: '١٥٠٠',
    })
  })

  it('يحفظ اختيار المطعم ويستعيده بعد إعادة فتح الإعداد', () => {
    const storage = memoryStorage()
    saveFirstRunDraft({ storeId: 'restaurant-store', idempotencyKey: 'restaurant-setup', storeName: 'مطعم المذاق', activity: 'restaurant', openingCash: '0' }, storage)
    expect(readFirstRunDraft(storage)).toMatchObject({ storeName: 'مطعم المذاق', activity: 'restaurant' })
  })

  it('يرفض المسودة غير الصالحة ولا يفسد المعالج', () => {
    const storage = memoryStorage()
    storage.setItem(FIRST_RUN_DRAFT_KEY, JSON.stringify({
      version: 2, storeId: 's1', idempotencyKey: 'k1', storeName: 'محل', activity: 'unknown', openingCash: 'abc', savedAt: 'now',
    }))
    expect(readFirstRunDraft(storage)).toBeNull()
  })

  it('requires explicit activity confirmation in old and unselected drafts without changing identity', () => {
    const storage = memoryStorage()
    saveFirstRunDraft({ storeId: 'same-store', idempotencyKey: 'same-key', storeName: 'محل', activity: 'grocery', openingCash: '0', activityChosen: false }, storage)
    expect(readFirstRunDraft(storage)).toMatchObject({ activityChosen: false, storeId: 'same-store', idempotencyKey: 'same-key' })
    const old = JSON.parse(storage.getItem(FIRST_RUN_DRAFT_KEY)!)
    delete old.activityChosen
    storage.setItem(FIRST_RUN_DRAFT_KEY, JSON.stringify(old))
    expect(readFirstRunDraft(storage)).toMatchObject({ activityChosen: false, activity: 'grocery', storeId: 'same-store', idempotencyKey: 'same-key' })
  })

  it('يمسح المسودة بعد اكتمال الإعداد', () => {
    const storage = memoryStorage()
    saveFirstRunDraft({ storeId: 'local-store-2', idempotencyKey: 'setup-key-2', storeName: 'محل', activity: 'mixed', openingCash: '0' }, storage)
    clearFirstRunDraft(storage)
    expect(readFirstRunDraft(storage)).toBeNull()
  })
})

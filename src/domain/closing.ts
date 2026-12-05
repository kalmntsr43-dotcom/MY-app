import { db } from '../data/db'
import { adenDateKey } from './ledger'
import type { DayClose, EntityId } from './types'

export async function closeDay(
  storeId: EntityId,
  actualCash: number,
  note?: string,
  dateKey = adenDateKey(),
  idempotencyKey = crypto.randomUUID(),
): Promise<DayClose> {
  if (!Number.isSafeInteger(actualCash) || actualCash < 0) throw new Error('الرصيد الفعلي يجب أن يكون عدداً صحيحاً موجباً')
  return db.transaction('rw', [db.dayCloses, db.cashAccounts, db.operations], async () => {
    const existing = await db.dayCloses
      .where('[storeId+idempotencyKey]')
      .equals([storeId, idempotencyKey])
      .first()
    if (existing) return existing

    const previous = await db.dayCloses
      .where('storeId').equals(storeId)
      .filter((close) => close.dateKey === dateKey)
      .first()
    if (previous) return previous

    const cash = await db.cashAccounts.where('storeId').equals(storeId).first()
    const expectedCash = cash?.balance ?? 0
    const timestamp = new Date().toISOString()
    const close: DayClose = {
      id: crypto.randomUUID(),
      storeId,
      createdAt: timestamp,
      updatedAt: timestamp,
      dateKey,
      expectedCash,
      actualCash,
      difference: actualCash - expectedCash,
      note,
      idempotencyKey,
    }
    await db.dayCloses.put(close)
    return close
  })
}

export async function isDayClosed(storeId: EntityId, dateKey: string): Promise<boolean> {
  return Boolean(await db.dayCloses
    .where('storeId').equals(storeId)
    .filter((close) => close.dateKey === dateKey)
    .first())
}

import { db } from '../data/db'
import { enqueueSyncEvent } from '../data/syncOutbox'
import { adenDateKey } from './ledger'
import type { DayClose, EntityId } from './types'


async function enqueueDayCloseSync(close: DayClose): Promise<void> {
  await enqueueSyncEvent({
    storeId: close.storeId,
    eventType: 'day_close.created',
    idempotencyKey: close.idempotencyKey,
    payload: { schemaVersion: 1, dayClose: close },
  })
}

function validateDateKey(dateKey: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('تاريخ الإقفال غير صالح')
  const parsed = new Date(`${dateKey}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateKey) {
    throw new Error('تاريخ الإقفال غير صالح')
  }
}

export async function closeDay(
  storeId: EntityId,
  actualCash: number,
  note?: string,
  dateKey = adenDateKey(),
  idempotencyKey = crypto.randomUUID(),
): Promise<DayClose> {
  if (!Number.isSafeInteger(actualCash) || actualCash < 0) throw new Error('الرصيد الفعلي يجب أن يكون عدداً صحيحاً غير سالب')
  validateDateKey(dateKey)

  return db.transaction('rw', [db.dayCloses, db.cashAccounts, db.cashMovements, db.stores, db.syncOutbox], async () => {
    const store = await db.stores.get(storeId)
    if (!store) throw new Error('المحل غير موجود')

    const existing = await db.dayCloses
      .where('[storeId+idempotencyKey]')
      .equals([storeId, idempotencyKey])
      .first()
    if (existing) {
      if (existing.dateKey !== dateKey ||
          existing.actualCash !== actualCash ||
          (existing.note ?? '') !== (note ?? '')) {
        throw new Error('مفتاح إقفال اليوم مستخدم لطلب مختلف؛ راجع الإقفال السابق')
      }
      await enqueueDayCloseSync(existing)
      return existing
    }

    const previous = await db.dayCloses
      .where('[storeId+dateKey]').equals([storeId, dateKey])
      .first()
    if (previous) {
      if (previous.actualCash !== actualCash) {
        throw new Error('تم إقفال هذا اليوم بمبلغ فعلي مختلف؛ لا يمكن استبدال الإقفال بصمت')
      }
      await enqueueDayCloseSync(previous)
      return previous
    }

    const cash = await db.cashAccounts.where('storeId').equals(storeId).first()
    if (cash && !Number.isSafeInteger(cash.balance)) throw new Error('رصيد الصندوق المسجل غير صالح؛ تعذر إقفال اليوم')

    // The cash movement ledger, not the current running balance, determines
    // expected cash for a historical date. This prevents future-dated entries
    // from changing a prior day's close.
    const movements = await db.cashMovements.where('storeId').equals(storeId).toArray()
    let expectedCash = 0
    let ledgerBalance = 0
    for (const movement of movements) {
      if (!Number.isSafeInteger(movement.amount) || movement.amount < 0 ||
          (movement.direction !== 'in' && movement.direction !== 'out')) {
        throw new Error('توجد حركة صندوق بمبلغ أو اتجاه غير صالح؛ تعذر إقفال اليوم')
      }
      const signedAmount = movement.direction === 'in' ? movement.amount : -movement.amount
      const nextLedgerBalance = ledgerBalance + signedAmount
      if (!Number.isSafeInteger(nextLedgerBalance)) throw new Error('إجمالي حركات الصندوق يتجاوز الحد الحسابي الآمن')
      ledgerBalance = nextLedgerBalance
      if (movement.dateKey <= dateKey) {
        const nextExpectedCash = expectedCash + signedAmount
        if (!Number.isSafeInteger(nextExpectedCash)) throw new Error('رصيد الصندوق المتوقع يتجاوز الحد الحسابي الآمن')
        expectedCash = nextExpectedCash
      }
    }
    if (cash && cash.balance !== ledgerBalance) {
      throw new Error('رصيد الصندوق لا يطابق سجل الحركات؛ يلزم مراجعة الحركات قبل الإقفال')
    }
    if (!cash && movements.length > 0) {
      throw new Error('توجد حركات صندوق دون حساب صندوق؛ تعذر إقفال اليوم')
    }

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
    if (!Number.isSafeInteger(close.difference)) throw new Error('فرق الصندوق يتجاوز الحد الحسابي الآمن')
    await db.dayCloses.put(close)
    await enqueueDayCloseSync(close)
    return close
  })
}

export async function isDayClosed(storeId: EntityId, dateKey: string): Promise<boolean> {
  return Boolean(await db.dayCloses
    .where('storeId').equals(storeId)
    .filter((close) => close.dateKey === dateKey)
    .first())
}

/** A close freezes the ledger prefix through its date. Earlier postings
 * would otherwise silently change the already-certified expected balance. */
export async function isPostingDateClosed(storeId: EntityId, dateKey: string): Promise<boolean> {
  validateDateKey(dateKey)
  return Boolean(await db.dayCloses.where('[storeId+dateKey]')
    .between([storeId,dateKey],[storeId,'9999-12-31'],true,true).first())
}

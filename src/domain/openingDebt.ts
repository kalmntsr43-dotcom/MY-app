import { db } from '../data/db'
import { enqueueSyncEvent } from '../data/syncOutbox'
import { isPostingDateClosed } from './closing'
import { adenDateKey } from './ledger'
import { sumSafeIntegers } from './money'
import { normalizeDebtNote } from './debtNote'
import type { Debt } from './types'

export interface OpeningDebtCommand {
  storeId: string
  partyType: 'customer' | 'supplier'
  partyId: string
  amount: number
  dateKey: string
  note?: string
}

/** Transfer a pre-existing balance without creating a sale, purchase or cash movement. */
export async function createOpeningDebt(input: OpeningDebtCommand & { idempotencyKey: string }): Promise<Debt> {
  const note = normalizeDebtNote(input.note)
  if (input.partyType !== 'customer' && input.partyType !== 'supplier') throw new Error('نوع الحساب غير صالح')
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new Error('أدخل مبلغ دين صحيحاً موجباً')
  if (!input.idempotencyKey.trim()) throw new Error('مفتاح العملية غير صالح')
  return db.transaction('rw', [db.stores, db.customers, db.suppliers, db.debts, db.operations, db.dayCloses, db.syncOutbox], async () => {
    const store = await db.stores.get(input.storeId)
    if (!store || (store.role !== 'owner' && store.role !== 'manager')) throw new Error('إضافة الدين السابق متاحة للمالك والمدير فقط')
    const existing = await db.operations.where('[storeId+idempotencyKey]').equals([input.storeId, input.idempotencyKey]).first()
    if (existing) {
      const debt = await db.debts.get(existing.referenceId)
      if (existing.operation !== 'opening' || !debt || debt.storeId !== input.storeId || debt.referenceId !== input.storeId ||
          debt.partyType !== input.partyType || debt.partyId !== input.partyId || debt.originalAmount !== input.amount || debt.dateKey !== input.dateKey || normalizeDebtNote(debt.note) !== note) {
        throw new Error('مفتاح العملية مستخدم لدين مختلف')
      }
      return debt
    }
    if (input.dateKey !== adenDateKey()) throw new Error('تغير يوم التسجيل؛ راجع المسودة قبل بدء عملية جديدة')
    if (await isPostingDateClosed(input.storeId, input.dateKey)) throw new Error('اليوم مقفل؛ لا يمكن تسجيل دين جديد فيه')
    const party = input.partyType === 'customer' ? await db.customers.get(input.partyId) : await db.suppliers.get(input.partyId)
    if (!party || party.storeId !== input.storeId) throw new Error('الحساب لا ينتمي لهذا المحل')
    const current = await db.debts.where('storeId').equals(input.storeId).filter(d => d.partyType === input.partyType && d.partyId === input.partyId).toArray()
    if (!Number.isSafeInteger(party.balance) || party.balance < 0 || current.some(d => !Number.isSafeInteger(d.originalAmount) || !Number.isSafeInteger(d.remainingAmount) || d.remainingAmount < 0 || d.remainingAmount > d.originalAmount || d.settled !== (d.remainingAmount === 0)) ||
        sumSafeIntegers(current.map(d => d.remainingAmount)) !== party.balance) throw new Error('الرصيد لا يطابق سجل الديون؛ راجع الحساب أولاً')
    const balance = sumSafeIntegers([party.balance, input.amount])
    const timestamp = new Date().toISOString()
    const debt: Debt = {
      id: crypto.randomUUID(), storeId: input.storeId, partyType: input.partyType, partyId: input.partyId,
      referenceId: input.storeId, originalAmount: input.amount, remainingAmount: input.amount,
      dateKey: input.dateKey, settled: false, createdAt: timestamp, updatedAt: timestamp,
      ...(note ? { note } : {}),
    }
    if (input.partyType === 'customer') await db.customers.update(party.id, { balance, updatedAt: timestamp })
    else await db.suppliers.update(party.id, { balance, updatedAt: timestamp })
    await db.debts.add(debt)
    await db.operations.add({ id: crypto.randomUUID(), storeId: input.storeId, operation: 'opening', referenceId: debt.id, dateKey: input.dateKey, idempotencyKey: input.idempotencyKey, createdAt: timestamp, updatedAt: timestamp })
    await enqueueSyncEvent({ storeId: input.storeId, eventType: 'debt.opening_created', idempotencyKey: input.idempotencyKey, payload: { schemaVersion: 1, party: { ...party, balance, updatedAt: timestamp }, debt } })
    return debt
  })
}

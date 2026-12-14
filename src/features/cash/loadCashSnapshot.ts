import { db } from '../../data/db'
import { adenDateKey } from '../../domain/ledger'

/** A single read transaction, preserving the original day and store filters. */
export async function loadCashSnapshot(storeId: string, dateKey = adenDateKey()) {
  const [cash, movements, expenses, close] = await db.transaction(
        'r', [db.cashAccounts, db.cashMovements, db.expenses, db.dayCloses],
        () => Promise.all([
          db.cashAccounts.where('storeId').equals(storeId).first(),
          db.cashMovements.where('storeId').equals(storeId).reverse().sortBy('createdAt'),
          db.expenses.where('storeId').equals(storeId).reverse().sortBy('createdAt'),
          db.dayCloses.where('storeId').equals(storeId).filter((item) => item.dateKey === dateKey).first(),
        ]),
      )
  return { dateKey, cash: cash ?? null, movements, expenses, close: close ?? null }
}
